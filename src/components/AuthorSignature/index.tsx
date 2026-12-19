import { Github } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { openInBrowser } from '../../lib/tauri/filesystem'
import styles from './AuthorSignature.module.css'

const AUTHOR_NAME = 'Alan Carvalho'
const AUTHOR_HANDLE = 'vnxcarvalho'
const AUTHOR_URL = `https://github.com/${AUTHOR_HANDLE}`

/**
 * The author's signature: "Authored by Alan Carvalho · <GitHub> vnxcarvalho". `compact` keeps only
 * the GitHub handle, with the full line in its tooltip, for narrow places such as the sidebar.
 */
export function AuthorSignature({
  className,
  compact = false,
}: {
  className?: string
  compact?: boolean
}) {
  const t = useT()
  if (compact) {
    return (
      <button
        type="button"
        className={
          className
            ? `${styles.handle} ${styles.compact} ${className}`
            : `${styles.handle} ${styles.compact}`
        }
        title={`${t('signature.authoredBy', { name: AUTHOR_NAME })} · ${t('signature.openGithub')}`}
        aria-label={t('signature.openGithub')}
        onClick={() => void openInBrowser(AUTHOR_URL)}
      >
        <Github size={13} aria-hidden="true" />
        <span>{AUTHOR_HANDLE}</span>
      </button>
    )
  }
  return (
    <p className={className ? `${styles.signature} ${className}` : styles.signature}>
      <span>{t('signature.authoredBy', { name: AUTHOR_NAME })}</span>
      <span className={styles.separator} aria-hidden="true">
        ·
      </span>
      <button
        type="button"
        className={styles.handle}
        title={t('signature.openGithub')}
        onClick={() => void openInBrowser(AUTHOR_URL)}
      >
        <Github size={14} aria-hidden="true" />
        <span>{AUTHOR_HANDLE}</span>
      </button>
    </p>
  )
}
