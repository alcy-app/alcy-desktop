import { useCallback, useRef, useState } from 'react'
import { pickHarFile, readHarArchive, type ReadHarArchiveError } from '../../bindings/read-har-archive'
import { useLanguage } from '../../shared/i18n/use-language'
import { useToast } from '../../shared/ui/use-toast'
import { harArchiveEntries } from './har-import'
import type { RecordedEntryInput } from './har-redaction'

function megabytes(bytes: number) {
  return Math.round(bytes / (1024 * 1024))
}

/** Opens `.har` files in the recorder panel only: no collection is created.
 * One import runs at a time; files dropped meanwhile are ignored. */
export function useHarArchiveImport(importEntries: (entries: readonly RecordedEntryInput[]) => void) {
  const { t } = useLanguage()
  const { showToast } = useToast()
  const [importing, setImporting] = useState(false)
  const busyRef = useRef(false)

  const errorMessage = useCallback(
    (error: ReadHarArchiveError) =>
      error.kind === 'tooLarge'
        ? t('devConsole.recorderImportTooLarge', { limit: megabytes(error.limitBytes) })
        : error.message,
    [t],
  )

  const importPaths = useCallback(
    async (paths: readonly string[]) => {
      if (busyRef.current || paths.length === 0) return
      busyRef.current = true
      setImporting(true)
      try {
        for (const path of paths) {
          const result = await readHarArchive(path)
          if (!result.ok) {
            showToast(t('devConsole.recorderImportError', { message: errorMessage(result.error) }), 'error')
            continue
          }
          const { archive } = result
          importEntries(harArchiveEntries(archive))
          const opened = t('devConsole.recorderImported', { count: archive.entries.length, file: archive.fileName })
          showToast(
            archive.omittedEntries > 0
              ? `${opened} ${t('devConsole.recorderImportOmitted', { count: archive.omittedEntries })}`
              : opened,
          )
        }
      } finally {
        busyRef.current = false
        setImporting(false)
      }
    },
    [errorMessage, importEntries, showToast, t],
  )

  const pickAndImport = useCallback(async () => {
    if (busyRef.current) return
    const path = await pickHarFile()
    if (path) await importPaths([path])
  }, [importPaths])

  return { importing, importPaths, pickAndImport }
}
