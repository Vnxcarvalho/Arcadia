//! Prompt hooks loaded into plain shell terminals when the experimental terminal autocomplete is
//! on. PowerShell gets a script that reports the current folder and the prompt text after every
//! prompt; CMD gets a `PROMPT` that reports the folder. The frontend needs both to complete paths.

use base64::Engine;
use portable_pty::CommandBuilder;

const POWERSHELL_SCRIPT: &str = include_str!("../assets/shell-integration/powershell.ps1");

/// The default `$P$G` prompt, followed by an OSC 633 property with the current folder. `$E` is the
/// escape character and `$E\` the string terminator; CMD expands `$P` inside the sequence too.
const CMD_PROMPT: &str = "$P$G$E]633;P;ArcadiaCmdCwd=$P$E\\";

fn is_cmd(shell: &str) -> bool {
    let name = shell.rsplit(['/', '\\']).next().unwrap_or(shell);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    stem.eq_ignore_ascii_case("cmd")
}

/// `-EncodedCommand` takes base64 of the UTF-16LE script, which avoids every quoting problem of
/// passing a multi-line script on the command line.
fn encoded_powershell_script() -> String {
    let utf16: Vec<u8> = POWERSHELL_SCRIPT
        .encode_utf16()
        .flat_map(|unit| unit.to_le_bytes())
        .collect();
    base64::engine::general_purpose::STANDARD.encode(utf16)
}

/// Adds the hook to an interactive PowerShell or CMD. Only a plain shell qualifies (PowerShell
/// launched as `<shell> -NoLogo`, CMD with no arguments): agents, orchestrator command lines,
/// elevated shells and other shells keep their argv untouched. Returns whether the hook was added.
pub fn apply(builder: &mut CommandBuilder) -> bool {
    let argv = builder.get_argv();
    if argv.len() == 1 && is_cmd(&argv[0].to_string_lossy()) {
        builder.env("PROMPT", CMD_PROMPT);
        return true;
    }
    let plain_powershell = argv.len() == 2
        && argv[1] == "-NoLogo"
        && crate::cli_resolver::is_powershell(&argv[0].to_string_lossy());
    if !plain_powershell {
        return false;
    }
    builder.arg("-NoExit");
    builder.arg("-EncodedCommand");
    builder.arg(encoded_powershell_script());
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn argv(builder: &CommandBuilder) -> Vec<String> {
        builder
            .get_argv()
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn hooks_a_plain_powershell() {
        let mut builder = CommandBuilder::new("pwsh.exe");
        builder.arg("-NoLogo");
        assert!(apply(&mut builder));
        let args = argv(&builder);
        assert_eq!(&args[1..4], ["-NoLogo", "-NoExit", "-EncodedCommand"]);
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(&args[4])
            .unwrap();
        let units: Vec<u16> = decoded
            .chunks(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        assert_eq!(String::from_utf16(&units).unwrap(), POWERSHELL_SCRIPT);
    }

    #[test]
    fn gives_a_plain_cmd_a_reporting_prompt() {
        let mut builder = CommandBuilder::new(r"C:\Windows\System32\cmd.exe");
        assert!(apply(&mut builder));
        assert_eq!(argv(&builder).len(), 1);
        let prompt = builder.get_env("PROMPT").unwrap().to_string_lossy().into_owned();
        assert_eq!(prompt, "$P$G$E]633;P;ArcadiaCmdCwd=$P$E\\");

        let mut with_command = CommandBuilder::new("cmd.exe");
        with_command.arg("/c");
        with_command.arg("dir");
        assert!(!apply(&mut with_command));
        assert!(with_command.get_env("PROMPT").is_none());
    }

    #[test]
    fn leaves_other_launches_alone() {
        let mut with_command = CommandBuilder::new("powershell.exe");
        with_command.arg("-NoLogo");
        with_command.arg("-Command");
        with_command.arg("npm run dev");
        assert!(!apply(&mut with_command));
        assert_eq!(argv(&with_command).len(), 4);

        let mut bash = CommandBuilder::new("/bin/bash");
        assert!(!apply(&mut bash));
        assert_eq!(argv(&bash).len(), 1);
    }
}
