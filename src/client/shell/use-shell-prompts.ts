import { useEffect, useRef, useState } from 'react'
import type { ConfigManagerApi } from '../api.ts'
import { evaluateStarPrompt } from '../../ui/star-prompt.ts'
import { evaluateReleaseNotesPrompt } from '../../ui/release-notes-prompt.ts'
import { runWhenIdle } from '../common/idle.ts'

export function useShellPrompts(api: ConfigManagerApi) {
  const [starPromptOpen, setStarPromptOpen] = useState(false)
  const starRepoUrl = useRef('')
  const starPromptChecked = useRef(false)

  useEffect(() => {
    if (starPromptChecked.current) return
    starPromptChecked.current = true
    runWhenIdle(() => {
      void (async () => {
        try {
          const status = await api.starPromptStatus()
          const ev = evaluateStarPrompt(
            { firstSeenAt: status.firstSeenAt, dismissed: status.dismissed, clicked: status.clicked },
            Date.now(),
          )
          if (ev.shouldRecordFirstSeen) {
            void api.saveStarPrompt({ firstSeenAt: Date.now() }).catch(() => {})
          }
          if (ev.shouldShow) {
            starRepoUrl.current = status.repoUrl
            setStarPromptOpen(true)
          }
        } catch {
          // 服务未就绪 / 挂载异常：不弹，静默
        }
      })()
    })
  }, [api])

  const handleStar = (): void => {
    setStarPromptOpen(false)
    const url = starRepoUrl.current
    if (url !== '') {
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.target = '_blank'
      anchor.rel = 'noreferrer'
      anchor.click()
    }
    void api.saveStarPrompt({ clicked: true }).catch(() => {})
  }

  const handleDismissStar = (): void => {
    setStarPromptOpen(false)
    void api.saveStarPrompt({ dismissed: true }).catch(() => {})
  }

  const handleStarBackdropClose = (): void => {
    setStarPromptOpen(false)
  }

  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false)
  const releaseNotesCurrentVersion = useRef('')
  const releaseNotesChecked = useRef(false)

  useEffect(() => {
    if (releaseNotesChecked.current) return
    releaseNotesChecked.current = true
    runWhenIdle(() => {
      void (async () => {
        try {
          const status = await api.releaseNotesPromptStatus()
          const currentVer = status.currentVersion ?? ''
          releaseNotesCurrentVersion.current = currentVer
          const ev = evaluateReleaseNotesPrompt(
            { lastSeenVersion: status.lastSeenVersion, dismissed: status.dismissed },
            currentVer,
          )
          if (ev.shouldShow) {
            setReleaseNotesOpen(true)
          }
        } catch {
          // 服务未就绪 / 网络异常：不弹，静默
        }
      })()
    })
  }, [api])

  const handleReleaseNotesConfirm = (): void => {
    setReleaseNotesOpen(false)
    const ver = releaseNotesCurrentVersion.current
    void api.saveReleaseNotesPrompt({ lastSeenVersion: ver !== '' ? ver : undefined }).catch(() => {})
  }

  const handleReleaseNotesNeverShow = (): void => {
    setReleaseNotesOpen(false)
    const ver = releaseNotesCurrentVersion.current
    void api.saveReleaseNotesPrompt({ dismissed: true, lastSeenVersion: ver !== '' ? ver : undefined }).catch(() => {})
  }

  const handleReleaseNotesClose = (): void => {
    handleReleaseNotesConfirm()
  }

  return {
    starPromptOpen,
    handleStar,
    handleDismissStar,
    handleStarBackdropClose,
    releaseNotesOpen,
    handleReleaseNotesConfirm,
    handleReleaseNotesNeverShow,
    handleReleaseNotesClose,
  }
}
