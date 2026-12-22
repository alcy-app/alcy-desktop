import { useLanguage } from '../../../shared/i18n/use-language'
import { formatDuration } from '../response-summary'
import { SummaryHoverCard } from './SummaryHoverCard'

interface ResponseTimingProps {
  durationMs: number
  /** Time to the response headers, connection included; `null` when it was not recorded. */
  waitingMs: number | null
}

/** Total time of the response, with how it splits between the first byte and the download. */
export function ResponseTiming({ durationMs, waitingMs }: ResponseTimingProps) {
  const { t } = useLanguage()
  const total = <span className="rw-response-metric">{formatDuration(durationMs)}</span>
  // Without the split there is nothing to draw: an empty or full bar would read as a measurement.
  if (waitingMs === null || durationMs <= 0) return total

  const firstByte = Math.min(waitingMs, durationMs)
  const download = durationMs - firstByte
  return (
    <SummaryHoverCard
      className="rw-response-timing"
      label={t('response.timingAria', { total: formatDuration(durationMs), firstByte: formatDuration(firstByte), download: formatDuration(download) })}
      trigger={
        <>
          {total}
          <span className="rw-response-timing-bar" aria-hidden="true">
            <span className="rw-response-timing-wait" style={{ flexGrow: firstByte }} />
            <span className="rw-response-timing-download" style={{ flexGrow: download }} />
          </span>
        </>
      }
    >
      <dl className="rw-network-card-list rw-response-timing-list">
        <dt data-part="wait">{t('devConsole.timing.ttfb')}</dt>
        <dd>{formatDuration(firstByte)}</dd>
        <dt data-part="download">{t('devConsole.timing.receive')}</dt>
        <dd>{formatDuration(download)}</dd>
        <dt>{t('devConsole.timing.total')}</dt>
        <dd>{formatDuration(durationMs)}</dd>
      </dl>
      <p className="rw-response-timing-hint">{t('response.timingHint')}</p>
    </SummaryHoverCard>
  )
}
