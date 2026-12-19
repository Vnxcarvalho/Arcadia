import { File, Folder } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

import { useT } from '../../lib/i18n'
import type { AutocompleteView } from './terminalAutocomplete'
import styles from './XTermView.module.css'

const ROW_HEIGHT = 24
const MAX_VISIBLE_ROWS = 8
const POPUP_PADDING = 8

/** The suggestion list under the cursor of a PowerShell terminal (experimental autocomplete). */
export function AutocompletePopup({
  view,
  onPick,
}: {
  view: AutocompleteView
  onPick: (index: number) => void
}) {
  const t = useT()
  const listRef = useRef<HTMLUListElement | null>(null)

  useEffect(() => {
    const selected = listRef.current?.children[view.selected] as HTMLElement | undefined
    selected?.scrollIntoView({ block: 'nearest' })
  }, [view.selected, view.items])

  const height = Math.min(view.items.length, MAX_VISIBLE_ROWS) * ROW_HEIGHT + POPUP_PADDING
  const fitsBelow = view.top + height <= window.innerHeight - 8
  const top = fitsBelow ? view.top : Math.max(8, view.top - view.lineHeight - height)
  const left = Math.min(view.left, window.innerWidth - 288)

  return createPortal(
    <ul
      ref={listRef}
      className={styles.autocomplete}
      style={{ left, top, maxHeight: MAX_VISIBLE_ROWS * ROW_HEIGHT + POPUP_PADDING }}
      role="listbox"
      aria-label={t('xterm.autocompleteLabel')}
      // Keeps focus in the terminal, so typing goes on while the list is open.
      onMouseDown={(event) => event.preventDefault()}
    >
      {view.items.map((item, index) => (
        <li
          key={item.path}
          role="option"
          aria-selected={index === view.selected}
          className={`${styles.autocompleteItem} ${
            index === view.selected ? styles.autocompleteItemSelected : ''
          }`}
          onClick={() => onPick(index)}
        >
          {item.is_dir ? (
            <Folder size={13} aria-hidden="true" />
          ) : (
            <File size={13} aria-hidden="true" />
          )}
          <span className={styles.autocompleteName}>{item.name}</span>
          {item.is_dir ? (
            <span className={styles.autocompleteKind}>{t('xterm.autocompleteFolder')}</span>
          ) : null}
        </li>
      ))}
    </ul>,
    document.body,
  )
}
