import type { ConnectionInfo } from '../../../bindings/execute-graphql-request'
import { useLanguage } from '../../../shared/i18n/use-language'
import { AlertIcon, GlobeIcon } from '../../../shared/ui/icons'
import { SummaryHoverCard } from './SummaryHoverCard'

/**
 * Globe in the response summary with the connection details. It takes the
 * warning tone when the request went out with certificate verification off
 * (ADR 0058).
 */
export function ResponseNetworkBadge({ connection }: { connection: ConnectionInfo }) {
  const { t } = useLanguage()
  const unverified = connection.certificateVerificationDisabled

  return (
    <SummaryHoverCard
      className={`rw-network-badge${unverified ? ' rw-network-badge--warning' : ''}`}
      label={unverified ? `${t('response.networkBadgeAria')}: ${t('response.networkCertificateUnverified')}` : t('response.networkBadgeAria')}
      trigger={<GlobeIcon size={13} />}
    >
      {unverified && (
        <p className="rw-network-card-warning">
          <AlertIcon size={13} />
          <span>
            <strong>{t('response.networkCertificateUnverified')}</strong>
            <br />
            {t('response.networkCertificateUnverifiedHint')}
          </span>
        </p>
      )}
      <dl className="rw-network-card-list">
        <dt>{t('response.networkRemoteAddressLabel')}</dt>
        <dd>{connection.remoteAddress ?? t('response.networkUnknown')}</dd>
        <dt>{t('response.networkHttpVersionLabel')}</dt>
        <dd>{connection.httpVersion}</dd>
        <dt>{t('response.networkTlsLabel')}</dt>
        <dd>{connection.tlsCertificatePresent ? t('response.networkTlsPresent') : t('response.networkTlsAbsent')}</dd>
        {connection.tlsCertificatePresent && (
          <>
            <dt>{t('response.networkVerificationLabel')}</dt>
            <dd>{unverified ? t('response.networkVerificationOff') : t('response.networkVerificationOn')}</dd>
          </>
        )}
      </dl>
    </SummaryHoverCard>
  )
}
