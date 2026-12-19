import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DirectoryEntry } from '../../lib/tauri/filesystem'
import {
  completionContext,
  completionKeystrokes,
  decodeOscValue,
  matchEntries,
  resolveDirectory,
  TerminalAutocomplete,
} from './terminalAutocomplete'

const dir = (name: string): DirectoryEntry => ({ name, path: name, is_dir: true, size: null })
const file = (name: string): DirectoryEntry => ({ name, path: name, is_dir: false, size: 1 })

describe('completionContext', () => {
  it('opens on an empty argument after a path command', () => {
    expect(completionContext('cd ')).toMatchObject({
      command: 'cd',
      directory: '',
      prefix: '',
      rawPrefix: '',
      directoriesOnly: true,
    })
  })

  it('stays closed while the command name is typed or after a non-path command', () => {
    expect(completionContext('c')).toBeNull()
    expect(completionContext('cd')).toBeNull()
    expect(completionContext('git ')).toBeNull()
    expect(completionContext('npm run dev')).toBeNull()
  })

  it('splits the folder from the segment being typed', () => {
    expect(completionContext('cd src\\comp')).toMatchObject({
      directory: 'src\\',
      prefix: 'comp',
      rawPrefix: 'comp',
      separator: '\\',
    })
    expect(completionContext('code ./src/ma')).toMatchObject({
      directory: './src/',
      prefix: 'ma',
      separator: '/',
      directoriesOnly: false,
    })
  })

  it('completes path-like words after any command', () => {
    expect(completionContext('git add .\\sr')).toMatchObject({ directory: '.\\', prefix: 'sr' })
    expect(completionContext('git checkout fea')).toBeNull()
  })

  it('ignores flags and variables', () => {
    expect(completionContext('ls -Fo')).toBeNull()
    expect(completionContext('cd $HO')).toBeNull()
  })

  it('reads backtick escapes and quotes', () => {
    expect(completionContext('cd My` Folder\\Su')).toMatchObject({
      directory: 'My Folder\\',
      prefix: 'Su',
      rawPrefix: 'Su',
      quote: '',
    })
    expect(completionContext("cd 'My Folder\\Su")).toMatchObject({
      directory: 'My Folder\\',
      prefix: 'Su',
      quote: "'",
    })
    expect(completionContext('cd My` Fo')).toMatchObject({ prefix: 'My Fo', rawPrefix: 'My` Fo' })
  })

  it('starts over after a pipe or a semicolon', () => {
    expect(completionContext('echo hi; cd sr')).toMatchObject({ command: 'cd', prefix: 'sr' })
  })
})

describe('resolveDirectory', () => {
  const cwd = 'C:\\work\\app'
  it('resolves relative, absolute, home and drive-rooted folders', () => {
    expect(resolveDirectory(cwd, '', null)).toBe(cwd)
    expect(resolveDirectory(cwd, 'src\\', null)).toBe('C:\\work\\app\\src\\')
    expect(resolveDirectory(cwd, 'D:\\data\\', null)).toBe('D:\\data\\')
    expect(resolveDirectory(cwd, 'D:', null)).toBe('D:\\')
    expect(resolveDirectory(cwd, '~\\docs\\', 'C:\\Users\\me')).toBe('C:\\Users\\me\\docs\\')
    expect(resolveDirectory(cwd, '\\tools\\', null)).toBe('C:\\tools\\')
  })

  it('gives up without a folder to start from', () => {
    expect(resolveDirectory('', 'src\\', null)).toBeNull()
    expect(resolveDirectory(cwd, '~\\docs\\', null)).toBeNull()
  })
})

describe('matchEntries', () => {
  const entries = [dir('.git'), dir('src'), dir('Scripts'), file('setup.ps1'), file('README.md')]
  it('filters case-insensitively and hides dot entries unless asked for', () => {
    expect(
      matchEntries(entries, { prefix: 's', directoriesOnly: false }).map((e) => e.name),
    ).toEqual(['src', 'Scripts', 'setup.ps1'])
    expect(
      matchEntries(entries, { prefix: '.', directoriesOnly: false }).map((e) => e.name),
    ).toEqual(['.git'])
  })

  it('keeps folders only for cd', () => {
    expect(
      matchEntries(entries, { prefix: 's', directoriesOnly: true }).map((e) => e.name),
    ).toEqual(['src', 'Scripts'])
  })
})

describe('completionKeystrokes', () => {
  it('types only the missing tail when the entry extends the input', () => {
    const context = completionContext('cd sr')!
    expect(completionKeystrokes(context, dir('src'))).toBe('c\\')
  })

  it('rewrites the segment when the case differs', () => {
    const context = completionContext('cd scr')!
    expect(completionKeystrokes(context, dir('Scripts'))).toBe('\x7f\x7f\x7fScripts\\')
  })

  it('escapes names for the quoting in use', () => {
    expect(completionKeystrokes(completionContext('cd ')!, dir('My Folder'))).toBe('My` Folder\\')
    expect(completionKeystrokes(completionContext("cat 'it")!, file("it's.txt"))).toBe("''s.txt")
  })
})

describe('decodeOscValue', () => {
  it('decodes UTF-8 base64 and tolerates garbage', () => {
    expect(decodeOscValue(btoa('C:\\work'))).toBe('C:\\work')
    expect(decodeOscValue('%%%')).toBe('')
  })
})

describe('TerminalAutocomplete', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const PROMPT = 'PS C:\\work> '

  function setup(entries: DirectoryEntry[]) {
    let line = PROMPT
    let osc: ((data: string) => boolean) | null = null
    const noop = () => ({ dispose() {} })
    const terminal = {
      cols: 80,
      rows: 24,
      element: {
        querySelector: () => ({ getBoundingClientRect: () => new DOMRect(0, 0, 800, 480) }),
      },
      parser: {
        registerOscHandler: (_code: number, handler: (data: string) => boolean) => {
          osc = handler
          return { dispose() {} }
        },
      },
      onWriteParsed: noop,
      onCursorMove: noop,
      onScroll: noop,
      onResize: noop,
      buffer: {
        active: {
          type: 'normal',
          baseY: 0,
          viewportY: 0,
          cursorY: 0,
          get cursorX() {
            return line.length
          },
          getLine: () => ({
            isWrapped: false,
            translateToString: (_trim: boolean, start = 0, end = line.length) =>
              line.slice(start, end),
          }),
        },
      },
    }
    const send = vi.fn((data: string) => {
      line += data
    })
    const onChange = vi.fn()
    const controller = new TerminalAutocomplete({
      terminal: terminal as never,
      listDirectory: async () => entries,
      homeDirectory: async () => null,
      send,
      onChange,
    })
    const prompt = () => {
      osc?.(`P;ArcadiaCwd=${btoa('C:\\work')}`)
      osc?.(`P;ArcadiaPrompt=${btoa(PROMPT)}`)
    }
    const cmdPrompt = () => {
      line = 'C:\\work>'
      osc?.('P;ArcadiaCmdCwd=C:\\work')
    }
    const type = (text: string) => {
      line += text
      controller.handleInput(text)
    }
    const settle = async () => {
      await vi.advanceTimersByTimeAsync(100)
      // Anything scheduled while the first update ran.
      await vi.advanceTimersByTimeAsync(100)
    }
    const key = (name: string) => controller.handleKey(new KeyboardEvent('keydown', { key: name }))
    return { controller, send, onChange, prompt, cmdPrompt, type, settle, key }
  }

  it('completes the highlighted entry on Enter without touching the arrows', async () => {
    vi.useFakeTimers()
    const { send, prompt, type, settle, key, controller } = setup([dir('src'), dir('scripts')])
    prompt()
    type('cd ')
    ;(controller as unknown as { schedule: () => void }).schedule()
    await settle()
    expect(key('Enter')).toBe(true)
    expect(send).toHaveBeenLastCalledWith('src\\')
  })

  it('keeps suggesting inside a folder, and runs the line on Enter unless an entry is picked', async () => {
    vi.useFakeTimers()
    const { send, prompt, type, settle, key, controller, onChange } = setup([
      dir('src'),
      dir('scripts'),
    ])
    const schedule = () => (controller as unknown as { schedule: () => void }).schedule()
    prompt()
    type('cd ')
    schedule()
    await settle()
    expect(key('Enter')).toBe(true)
    expect(send).toHaveBeenLastCalledWith('src\\')

    // The folder's contents show next, with nothing highlighted.
    schedule()
    await settle()
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ selected: -1 }))
    expect(key('Enter')).toBe(false)

    // An arrow picks an entry, and Enter completes it.
    expect(key('ArrowDown')).toBe(true)
    expect(key('Enter')).toBe(true)
    expect(send).toHaveBeenLastCalledWith('src\\')
  })

  it('closes the list after Enter completes a file', async () => {
    vi.useFakeTimers()
    const { send, prompt, type, settle, key, controller } = setup([
      file('notes.md'),
      file('nav.md'),
    ])
    const schedule = () => (controller as unknown as { schedule: () => void }).schedule()
    prompt()
    type('code n')
    schedule()
    await settle()
    expect(key('Enter')).toBe(true)
    expect(send).toHaveBeenLastCalledWith('otes.md')
    schedule()
    await settle()
    expect(key('Enter')).toBe(false)
  })

  it('takes the entry picked with the arrows', async () => {
    vi.useFakeTimers()
    const { send, prompt, type, settle, key, controller } = setup([dir('src'), dir('scripts')])
    prompt()
    type('cd ')
    ;(controller as unknown as { schedule: () => void }).schedule()
    await settle()
    expect(key('ArrowDown')).toBe(true)
    expect(key('Enter')).toBe(true)
    expect(send).toHaveBeenLastCalledWith('scripts\\')
  })

  it('works the same at a CMD prompt, quoting names with spaces', async () => {
    vi.useFakeTimers()
    const { send, cmdPrompt, type, settle, key, controller, onChange } = setup([
      dir('My Folder'),
      dir('src'),
    ])
    const schedule = () => (controller as unknown as { schedule: () => void }).schedule()
    cmdPrompt()
    type('cd ')
    schedule()
    await settle()
    expect(key('Enter')).toBe(true)
    expect(send).toHaveBeenLastCalledWith('"My Folder\\')
    schedule()
    await settle()
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ selected: -1 }))
    expect(key('Enter')).toBe(false)
  })

  it('stays out of the way when the only match is what was typed', async () => {
    vi.useFakeTimers()
    const { prompt, type, settle, key, controller } = setup([dir('src')])
    prompt()
    type('cd src')
    ;(controller as unknown as { schedule: () => void }).schedule()
    await settle()
    expect(key('Enter')).toBe(false)
  })
})

describe('CMD dialect', () => {
  it('opens after CMD path commands and skips switches', () => {
    expect(completionContext('cd ', 'cmd')).toMatchObject({ dialect: 'cmd', directoriesOnly: true })
    expect(completionContext('cd /d ', 'cmd')).toMatchObject({ directoriesOnly: true })
    expect(completionContext('dir /', 'cmd')).toBeNull()
    expect(completionContext('type sr', 'cmd')).toMatchObject({
      prefix: 'sr',
      directoriesOnly: false,
    })
    expect(completionContext('sl ', 'cmd')).toBeNull()
  })

  it('reads quotes anywhere, caret escapes and command separators', () => {
    expect(completionContext('cd "My Folder\\Su', 'cmd')).toMatchObject({
      directory: 'My Folder\\',
      prefix: 'Su',
      quote: '"',
      rawToken: '"My Folder\\Su',
    })
    expect(completionContext('cd My^&Co\\x', 'cmd')).toMatchObject({ directory: 'My&Co\\' })
    expect(completionContext('echo hi && cd sr', 'cmd')).toMatchObject({
      command: 'cd',
      prefix: 'sr',
    })
  })

  it('quotes the whole argument when the name needs it', () => {
    expect(completionKeystrokes(completionContext('cd sr', 'cmd')!, dir('src'))).toBe('c\\')
    expect(completionKeystrokes(completionContext('cd ', 'cmd')!, dir('My Folder'))).toBe(
      '"My Folder\\',
    )
    expect(completionKeystrokes(completionContext('cd docs\\My', 'cmd')!, dir('My Folder'))).toBe(
      '\x7f'.repeat('docs\\My'.length) + '"docs\\My Folder\\',
    )
    expect(completionKeystrokes(completionContext('type a', 'cmd')!, file('a b.txt'))).toBe(
      '\x7f"a b.txt"',
    )
    expect(completionKeystrokes(completionContext('cd "My Folder\\', 'cmd')!, dir('Sub Dir'))).toBe(
      'Sub Dir\\',
    )
  })
})
