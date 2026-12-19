import { Github } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { openInBrowser } from '../../lib/tauri/filesystem'
import styles from './AuthorSignature.module.css'

const AUTHOR_NAME = 'Alan Carvalho'
const AUTHOR_HANDLE = 'vnxcarvalho'
const AUTHOR_URL = `https://github.com/${AUTHOR_HANDLE}`

/** The author's signature: "Authored by Alan Carvalho · <GitHub> vnxcarvalho". */
export function AuthorSignature({ className }: { className?: string }) {
  const t = useT()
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
