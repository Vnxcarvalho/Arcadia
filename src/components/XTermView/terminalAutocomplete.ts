import type { IDisposable, Terminal } from '@xterm/xterm'

import type { DirectoryEntry } from '../../lib/tauri/filesystem'

/**
 * Experimental path autocomplete for PowerShell and CMD terminals.
 *
 * In PowerShell, the prompt hook (`src-tauri/assets/shell-integration/powershell.ps1`) reports the
 * current folder and the plain text of the prompt's last line after every prompt. In CMD, the
 * `PROMPT` the backend sets reports the folder, and the prompt is that folder followed by `>`.
 * With both, the typed command is the text between the prompt and the cursor, read straight from
 * the terminal buffer, so this works without knowing the line editor's internal state.
 */

export type ShellDialect = 'powershell' | 'cmd'

/** Commands whose arguments are paths, so the popup opens before anything is typed. */
const PATH_COMMANDS = new Set([
  'cd',
  'chdir',
  'sl',
  'set-location',
  'pushd',
  'push-location',
  'ls',
  'dir',
  'gci',
  'get-childitem',
  'cat',
  'gc',
  'get-content',
  'type',
  'code',
  'cursor',
  'rider',
  'idea',
  'explorer',
  'ii',
  'invoke-item',
  'start',
  'rm',
  'del',
  'remove-item',
  'mv',
  'move',
  'move-item',
  'cp',
  'copy',
  'copy-item',
  'ni',
  'new-item',
  'mkdir',
  'notepad',
  'vim',
  'nvim',
])

/** Of those, the ones that only take a folder. */
const DIRECTORY_COMMANDS = new Set(['cd', 'chdir', 'sl', 'set-location', 'pushd', 'push-location'])

const CMD_PATH_COMMANDS = new Set([
  'cd',
  'chdir',
  'pushd',
  'dir',
  'type',
  'more',
  'copy',
  'xcopy',
  'robocopy',
  'move',
  'del',
  'erase',
  'md',
  'mkdir',
  'rd',
  'rmdir',
  'ren',
  'rename',
  'attrib',
  'start',
  'notepad',
  'code',
  'cursor',
  'explorer',
])

const CMD_DIRECTORY_COMMANDS = new Set(['cd', 'chdir', 'pushd', 'rd', 'rmdir'])

/** Characters that make CMD split or reinterpret an unquoted argument. */
const CMD_NEEDS_QUOTES = /[\s&|()<>^,;=]/

/** Characters an unquoted PowerShell argument must escape with a backtick. */
const POWERSHELL_SPECIAL = new Set([
  ' ',
  '(',
  ')',
  '{',
  '}',
  '$',
  ';',
  ',',
  "'",
  '"',
  '&',
  '|',
  '@',
  '#',
  '`',
  '<',
  '>',
])

export const MAX_SUGGESTIONS = 50

export type CompletionContext = {
  dialect: ShellDialect
  /** Lower-cased command name of the segment being typed. */
  command: string
  /** Quote the current argument was opened with, if any. */
  quote: '' | "'" | '"'
  /** The folder part of the argument as the user wrote it, unescaped (`src\`, `..\`, `C:\`). */
  directory: string
  /** What the user typed of the last path segment, unescaped. */
  prefix: string
  /** The same segment exactly as typed (escapes included): what an accepted item replaces. */
  rawPrefix: string
  /** The whole argument exactly as typed, quotes included: what CMD rewrites to add quotes. */
  rawToken: string
  /** Separator the user is writing paths with. */
  separator: '\\' | '/'
  directoriesOnly: boolean
}

type Token = {
  /** Index in the input where the argument starts, its opening quote included. */
  start: number
  value: string
  quote: '' | "'" | '"'
  /** Raw index, in the input, of each character of `value`; one extra entry for the end. */
  rawIndex: number[]
}

/** Splits the command line into arguments the way PowerShell reads them, closely enough. */
function tokenize(input: string): { tokens: Token[]; endsWithSpace: boolean } {
  const tokens: Token[] = []
  let current: Token | null = null
  let quote: '' | "'" | '"' = ''
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (quote && current) {
      if (char === quote) {
        quote = ''
        continue
      }
      if (quote === '"' && char === '`' && index + 1 < input.length) {
        index++
        current.value += input[index]
        current.rawIndex.push(index - 1)
        continue
      }
      current.value += char
      current.rawIndex.push(index)
      continue
    }
    if (char === ' ' || char === '\t') {
      current = null
      continue
    }
    if (char === '|' || char === ';') {
      // A new command starts after a pipe or a statement separator.
      tokens.length = 0
      current = null
      continue
    }
    if (!current) {
      current = { start: index, value: '', quote: '', rawIndex: [] }
      tokens.push(current)
    }
    if ((char === "'" || char === '"') && current.value === '') {
      quote = char
      current.quote = char
      continue
    }
    if (char === '`' && index + 1 < input.length) {
      index++
      current.value += input[index]
      current.rawIndex.push(index - 1)
      continue
    }
    current.value += char
    current.rawIndex.push(index)
  }
  const last = input[input.length - 1]
  return { tokens, endsWithSpace: !quote && (last === ' ' || last === '\t') }
}

/**
 * Splits a CMD command line: double quotes toggle anywhere, `^` escapes the next character, and
 * `&` or `|` start a new command.
 */
function tokenizeCmd(input: string): { tokens: Token[]; endsWithSpace: boolean } {
  const tokens: Token[] = []
  let current: Token | null = null
  let quoted = false
  const ensureToken = (index: number): Token => {
    if (!current) {
      current = { start: index, value: '', quote: '', rawIndex: [] }
      tokens.push(current)
    }
    return current
  }
  for (let index = 0; index < input.length; index++) {
    const char = input[index]
    if (char === '"') {
      ensureToken(index)
      quoted = !quoted
      continue
    }
    if (!quoted) {
      if (char === ' ' || char === '\t') {
        current = null
        continue
      }
      if (char === '&' || char === '|') {
        tokens.length = 0
        current = null
        continue
      }
      if (char === '<' || char === '>') {
        current = null
        continue
      }
      if (char === '^' && index + 1 < input.length) {
        const token = ensureToken(index)
        index++
        token.value += input[index]
        token.rawIndex.push(index - 1)
        continue
      }
    }
    const token = ensureToken(index)
    token.value += char
    token.rawIndex.push(index)
  }
  const last = tokens[tokens.length - 1]
  if (last && quoted) last.quote = '"'
  const lastChar = input[input.length - 1]
  return { tokens, endsWithSpace: !quoted && (lastChar === ' ' || lastChar === '\t') }
}

/**
 * Reads what to complete from the text typed after the prompt. `null` when the cursor is not on a
 * path argument: the command name itself, a flag, a variable, or a word that does not look like a
 * path after a command that does not take one.
 */
export function completionContext(
  input: string,
  dialect: ShellDialect = 'powershell',
): CompletionContext | null {
  const cmd = dialect === 'cmd'
  const { tokens, endsWithSpace } = cmd ? tokenizeCmd(input) : tokenize(input)
  if (tokens.length === 0) return null
  const command = tokens[0].value.toLowerCase()
  const atNewArgument = endsWithSpace
  if (!atNewArgument && tokens.length < 2) return null

  const pathCommand = (cmd ? CMD_PATH_COMMANDS : PATH_COMMANDS).has(command)
  const directoriesOnly = (cmd ? CMD_DIRECTORY_COMMANDS : DIRECTORY_COMMANDS).has(command)

  if (atNewArgument) {
    if (!pathCommand) return null
    return {
      dialect,
      command,
      quote: '',
      directory: '',
      prefix: '',
      rawPrefix: '',
      rawToken: '',
      separator: '\\',
      directoriesOnly,
    }
  }

  const token = tokens[tokens.length - 1]
  const { value, quote } = token
  // A CMD switch starts with `/`; a PowerShell parameter with `-`, a variable with `$` or `@`.
  const isOption = cmd
    ? value.startsWith('/') && !input.slice(token.start).startsWith('"')
    : !quote && (value.startsWith('-') || value.startsWith('$') || value.startsWith('@'))
  if (isOption) return null
  const lastSeparator = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'))
  const looksLikePath =
    lastSeparator >= 0 || value.startsWith('.') || (!cmd && value.startsWith('~'))
  if (!pathCommand && !looksLikePath) return null

  const directory = value.slice(0, lastSeparator + 1)
  const prefix = value.slice(lastSeparator + 1)
  // The raw prefix runs from the first character of the segment to the end of the input; when the
  // segment is empty it is empty too.
  const rawStart = prefix ? token.rawIndex[lastSeparator + 1] : input.length
  return {
    dialect,
    command,
    quote,
    directory,
    prefix,
    rawPrefix: input.slice(rawStart),
    rawToken: input.slice(token.start),
    separator: lastSeparator >= 0 ? (value[lastSeparator] as '\\' | '/') : '\\',
    directoriesOnly,
  }
}

function isAbsolute(path: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\') || path.startsWith('//')
}

function joinPath(base: string, relative: string): string {
  if (!relative) return base
  const trimmed = base.replace(/[\\/]+$/, '')
  return `${trimmed}\\${relative}`
}

/** The folder to list for a context, or `null` when it cannot be resolved. */
export function resolveDirectory(
  cwd: string,
  directory: string,
  home: string | null,
): string | null {
  if (!directory) return cwd || null
  if (isAbsolute(directory)) return directory
  if (/^[a-zA-Z]:$/.test(directory)) return `${directory}\\`
  if (directory.startsWith('~')) {
    if (!home) return null
    return joinPath(home, directory.slice(1).replace(/^[\\/]/, ''))
  }
  if (!cwd) return null
  if (directory.startsWith('\\') || directory.startsWith('/')) {
    // Rooted on the current drive.
    const drive = /^[a-zA-Z]:/.exec(cwd)?.[0]
    return drive ? `${drive}${directory}` : null
  }
  return joinPath(cwd, directory)
}

/** Entries that match what was typed, folders first, case-insensitive like Windows paths. */
export function matchEntries(
  entries: readonly DirectoryEntry[],
  context: Pick<CompletionContext, 'prefix' | 'directoriesOnly'>,
): DirectoryEntry[] {
  const needle = context.prefix.toLowerCase()
  const showHidden = context.prefix.startsWith('.')
  return entries
    .filter((entry) => !context.directoriesOnly || entry.is_dir)
    .filter((entry) => showHidden || !entry.name.startsWith('.'))
    .filter((entry) => entry.name.toLowerCase().startsWith(needle))
    .slice(0, MAX_SUGGESTIONS)
}

function escapeName(name: string, quote: CompletionContext['quote']): string {
  if (quote === "'") return name.replace(/'/g, "''")
  if (quote === '"') return name.replace(/[`"$]/g, (char) => `\`${char}`)
  let escaped = ''
  for (const char of name) escaped += POWERSHELL_SPECIAL.has(char) ? `\`${char}` : char
  return escaped
}

/**
 * The keystrokes that turn the typed segment into the chosen entry: only the missing tail when the
 * entry extends what was typed, otherwise backspaces over the segment and the full name.
 */
export function completionKeystrokes(context: CompletionContext, entry: DirectoryEntry): string {
  const suffix = entry.is_dir ? context.separator : ''
  if (context.dialect === 'cmd' && !context.quote && CMD_NEEDS_QUOTES.test(entry.name)) {
    // CMD has no escape that survives every command, so the whole argument is rewritten in
    // quotes. A folder leaves the quote open, so the path can go on; a file closes it.
    const quoted = `"${context.directory}${entry.name}${entry.is_dir ? suffix : '"'}`
    return backspaces(context.rawToken) + quoted
  }
  // Windows file names cannot hold a double quote, so a quoted CMD argument takes names as they are.
  const name = context.dialect === 'cmd' ? entry.name : escapeName(entry.name, context.quote)
  const text = name + suffix
  if (text.startsWith(context.rawPrefix)) return text.slice(context.rawPrefix.length)
  return backspaces(context.rawPrefix) + text
}

function backspaces(text: string): string {
  return '\x7f'.repeat(Array.from(text).length)
}

export function decodeOscValue(value: string): string {
  try {
    const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return ''
  }
}

export type AutocompleteView = {
  items: DirectoryEntry[]
  selected: number
  /** Viewport coordinates of the start of the segment being completed. */
  left: number
  top: number
  /** Line height, so the popup can open above the line when there is no room below. */
  lineHeight: number
}

type Options = {
  terminal: Terminal
  listDirectory: (path: string) => Promise<DirectoryEntry[]>
  homeDirectory: () => Promise<string | null>
  send: (data: string) => void
  onChange: (view: AutocompleteView | null) => void
}

const LISTING_TTL_MS = 3000
const UPDATE_DELAY_MS = 40

export class TerminalAutocomplete {
  private readonly options: Options
  private readonly disposables: IDisposable[] = []
  private dialect: ShellDialect = 'powershell'
  private cwd = ''
  private promptText = ''
  private atPrompt = false
  private home: string | null = null
  private homeLoaded = false
  private context: CompletionContext | null = null
  private items: DirectoryEntry[] = []
  /** Highlighted entry; -1 when none is, so Enter goes to the shell. */
  private selected = 0
  /**
   * Set when Enter accepted a file: the list stays closed until the user types again, so the next
   * Enter runs the command instead of completing once more.
   */
  private closedUntilTyping = false
  /**
   * Set when Enter accepted a folder: its contents show next with nothing highlighted, so the next
   * Enter runs the command unless an arrow picks an entry first. Typing clears it.
   */
  private browsingAfterEnter = false
  private dismissedInput: string | null = null
  private lastInput: string | null = null
  private view: AutocompleteView | null = null
  private timer: number | null = null
  private sequence = 0
  private readonly listings = new Map<string, { at: number; entries: DirectoryEntry[] }>()

  constructor(options: Options) {
    this.options = options
    const { terminal } = options
    this.disposables.push(
      terminal.parser.registerOscHandler(633, (data) => this.handleOsc(data)),
      terminal.onWriteParsed(() => this.schedule()),
      terminal.onCursorMove(() => this.schedule()),
      terminal.onScroll(() => this.schedule()),
      terminal.onResize(() => this.schedule()),
    )
  }

  dispose() {
    if (this.timer !== null) window.clearTimeout(this.timer)
    for (const disposable of this.disposables) disposable.dispose()
    this.disposables.length = 0
    this.hide()
  }

  /** Called with every chunk the user sends to the shell. */
  handleInput(data: string) {
    if (data.includes('\r')) {
      // The command runs; the next prompt report turns the popup back on.
      this.atPrompt = false
      this.hide()
      return
    }
    this.closedUntilTyping = false
    this.browsingAfterEnter = false
  }

  /** Lets the popup take a key first. Returns true when the key was used. */
  handleKey(event: KeyboardEvent): boolean {
    if (!this.view || event.type !== 'keydown') return false
    if (event.ctrlKey || event.metaKey || event.altKey) return false
    switch (event.key) {
      case 'ArrowDown':
        this.move(1)
        return true
      case 'ArrowUp':
        this.move(-1)
        return true
      case 'Tab':
        if (event.shiftKey) return false
        this.accept(Math.max(0, this.selected))
        return true
      case 'Enter':
        // Like an IDE: Enter takes the highlighted entry. With none highlighted it runs the line.
        if (event.shiftKey || this.selected < 0) return false
        this.accept(this.selected, true)
        return true
      case 'Escape':
        this.dismissedInput = this.lastInput
        this.hide()
        return true
      default:
        return false
    }
  }

  /** Completes an entry. `close` keeps the list shut until the next keystroke. */
  accept(index: number, fromEnter = false) {
    const entry = this.items[index]
    const context = this.context
    if (!entry || !context) return
    const keystrokes = completionKeystrokes(context, entry)
    if (keystrokes) this.options.send(keystrokes)
    if (fromEnter && entry.is_dir) {
      // Keep suggesting: the folder's contents show next, with nothing highlighted yet.
      this.browsingAfterEnter = true
    } else if (fromEnter) {
      this.closedUntilTyping = true
      this.hide()
    } else if (!entry.is_dir) {
      // A file ends the argument; a folder stays open so its contents show next.
      this.dismissedInput = null
      this.hide()
    }
  }

  private move(step: number) {
    if (this.items.length === 0) return
    const count = this.items.length
    this.selected =
      this.selected < 0 ? (step > 0 ? 0 : count - 1) : (this.selected + step + count) % count
    this.publish()
  }

  private handleOsc(data: string): boolean {
    if (data.startsWith('P;ArcadiaCwd=')) {
      this.cwd = decodeOscValue(data.slice('P;ArcadiaCwd='.length))
      return true
    }
    if (data.startsWith('P;ArcadiaPrompt=')) {
      this.dialect = 'powershell'
      this.promptText = decodeOscValue(data.slice('P;ArcadiaPrompt='.length))
      this.promptReady()
      return true
    }
    if (data.startsWith('P;ArcadiaCmdCwd=')) {
      // CMD expands $P in place, so the folder arrives as plain text; the prompt is `$P$G`.
      this.dialect = 'cmd'
      this.cwd = data.slice('P;ArcadiaCmdCwd='.length)
      this.promptText = `${this.cwd}>`
      this.promptReady()
      return true
    }
    return false
  }

  private promptReady() {
    this.atPrompt = true
    this.closedUntilTyping = false
    this.browsingAfterEnter = false
    this.dismissedInput = null
    this.schedule()
  }

  private schedule() {
    if (this.timer !== null) return
    this.timer = window.setTimeout(() => {
      this.timer = null
      void this.update()
    }, UPDATE_DELAY_MS)
  }

  /** The text typed after the prompt, up to the cursor; `null` when not at the prompt. */
  private readInput(): string | null {
    const { terminal } = this.options
    const buffer = terminal.buffer.active
    if (buffer.type !== 'normal' || buffer.viewportY !== buffer.baseY) return null
    let row = buffer.baseY + buffer.cursorY
    const current = buffer.getLine(row)
    if (!current) return null
    let text = current.translateToString(false, 0, buffer.cursorX)
    // A long command wraps; walk back to the line the prompt is on.
    let line = current
    while (line.isWrapped && row > 0) {
      row--
      const previous = buffer.getLine(row)
      if (!previous) break
      text = previous.translateToString(false) + text
      line = previous
    }
    const prompt = this.promptText
    if (prompt && text.startsWith(prompt)) return text.slice(prompt.length)
    const trimmedPrompt = prompt.trimEnd()
    if (trimmedPrompt && text.startsWith(trimmedPrompt)) {
      return text.slice(trimmedPrompt.length).replace(/^ /, '')
    }
    return null
  }

  private async listing(path: string): Promise<DirectoryEntry[]> {
    const cached = this.listings.get(path)
    if (cached && Date.now() - cached.at < LISTING_TTL_MS) return cached.entries
    const entries = await this.options.listDirectory(path).catch(() => [])
    this.listings.set(path, { at: Date.now(), entries })
    return entries
  }

  private async update() {
    const sequence = ++this.sequence
    const input = this.atPrompt && !this.closedUntilTyping ? this.readInput() : null
    if (input === null) {
      this.lastInput = null
      this.hide()
      return
    }
    if (input !== this.lastInput) {
      this.lastInput = input
      this.selected = this.browsingAfterEnter ? -1 : 0
    }
    if (input === this.dismissedInput) {
      this.hide()
      return
    }
    const context = completionContext(input, this.dialect)
    if (!context) {
      this.hide()
      return
    }
    if (context.directory.startsWith('~') && !this.homeLoaded) {
      this.homeLoaded = true
      this.home = await this.options.homeDirectory().catch(() => null)
    }
    const directory = resolveDirectory(this.cwd, context.directory, this.home)
    if (!directory) {
      this.hide()
      return
    }
    const items = matchEntries(await this.listing(directory), context)
    if (sequence !== this.sequence) return
    // Nothing to offer when the only match is exactly what was typed: Enter then runs the command.
    const onlyMatchIsTyped =
      items.length === 1 && items[0].name.toLowerCase() === context.prefix.toLowerCase()
    if (items.length === 0 || onlyMatchIsTyped) {
      this.hide()
      return
    }
    this.context = context
    this.items = items
    if (this.selected >= items.length) this.selected = 0
    this.publish()
  }

  private publish() {
    const { terminal } = this.options
    const screen = terminal.element?.querySelector<HTMLElement>('.xterm-screen')
    const context = this.context
    if (!screen || !context || this.items.length === 0) {
      this.hide()
      return
    }
    const rect = screen.getBoundingClientRect()
    const cellWidth = rect.width / terminal.cols
    const cellHeight = rect.height / terminal.rows
    const buffer = terminal.buffer.active
    const column = Math.max(0, buffer.cursorX - Array.from(context.rawPrefix).length)
    this.view = {
      items: this.items,
      selected: this.selected,
      left: rect.left + column * cellWidth,
      top: rect.top + (buffer.cursorY + 1) * cellHeight,
      lineHeight: cellHeight,
    }
    this.options.onChange(this.view)
  }

  private hide() {
    this.context = null
    this.items = []
    if (!this.view) return
    this.view = null
    this.options.onChange(null)
  }
}
