import { useCallback, useState } from 'react'
import type { ClipboardEvent, ReactNode } from 'react'
import type { EnvironmentVariableDto } from '../../../bindings/list-environments'
import type { HttpMethodInput } from '../../../bindings/execute-rest-request'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { LoadingBar } from '../../../shared/ui/LoadingBar'
import { MenuItem, OptionsMenu } from '../../../shared/ui/Menu'
import { ChevronDownIcon, Spinner } from '../../../shared/ui/icons'
import { Select } from '../../../shared/ui/Select'
import { isShellCommand } from '../shell-paste-import'
import type { RouteParamEntry, WorkbenchProtocol } from '../request-workbench.types'
import { TemplateHighlightedField } from './TemplateHighlightedField'
import type { VariableDoc } from './VariablePreviewCard'

const HTTP_METHODS: HttpMethodInput[] = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']

interface EndpointBarProps {
  protocol: WorkbenchProtocol
  method: HttpMethodInput
  onMethodChange: (method: HttpMethodInput) => void
  endpointUrl: string
  onEndpointUrlChange: (value: string) => void
  onSend: () => void
  /** Send and save the response body to a file on success. */
  onSendAndDownload: () => void
  onCancel: () => void
  isSending: boolean
  environmentVariables: EnvironmentVariableDto[]
  routeParams?: RouteParamEntry[]
  onUpdateRouteParamValue?: (id: string, value: string) => void
  /** Documentation for path parameters used in the URL as variable placeholders. */
  pathParameterDocs?: Record<string, VariableDoc>
  /** Pasted curl/wget/grpcurl replaces an empty or fully selected URL with an imported request. */
  onPasteCommand?: (command: string) => void
  /** Lock the field while a pasted command is being converted. */
  isImportingCommand?: boolean
  /** Service/method picker shown in place of the HTTP method for gRPC. */
  grpcMethodPicker?: ReactNode
  /** Schema source and service refresh at the end of the gRPC URL field. */
  grpcSchemaControls?: ReactNode
  /** WebSocket only: whether the connection is open, so the action becomes Disconnect. */
  websocketOpen?: boolean
  /** WebSocket only: closes the open connection normally. */
  onDisconnect?: () => void
  /** Replaces the Send label and its options, for tabs whose action is not a plain send. */
  actionLabel?: string
}

export function EndpointBar({
  protocol,
  method,
  onMethodChange,
  endpointUrl,
  onEndpointUrlChange,
  onSend,
  onSendAndDownload,
  onCancel,
  isSending,
  environmentVariables,
  routeParams,
  onUpdateRouteParamValue,
  pathParameterDocs,
  onPasteCommand,
  isImportingCommand = false,
  grpcMethodPicker,
  grpcSchemaControls,
  websocketOpen = false,
  onDisconnect,
  actionLabel,
}: EndpointBarProps) {
  const { t } = useLanguage()
  const methodClass =
    protocol === 'rest'
      ? `rw-endpoint-method--${method}`
      : protocol === 'websocket'
        ? 'rw-endpoint-method--websocket'
        : 'rw-endpoint-method--graphql'
  // HTTP options (save the response to a file) do not apply to gRPC or WebSocket.
  const sendOnly = protocol === 'grpc' || protocol === 'websocket' || actionLabel !== undefined

  // Import only when pasting would replace the entire URL (empty or fully selected).
  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const replacesAll = input.selectionStart === 0 && input.selectionEnd === input.value.length
    if (!onPasteCommand || (endpointUrl.trim() !== '' && !replacesAll)) return
    const text = event.clipboardData.getData('text/plain')
    if (!isShellCommand(text)) return
    event.preventDefault()
    onPasteCommand(text)
  }

  return (
    <div className="rw-endpoint-bar">
      <div className="rw-endpoint-field" aria-busy={isImportingCommand || undefined}>
        {protocol === 'grpc' ? (
          grpcMethodPicker
        ) : protocol === 'rest' ? (
          <Select
            className={`rw-endpoint-method rw-endpoint-method--select ${methodClass}`}
            aria-label={t('endpointBar.methodLabel')}
            value={method}
            onChange={(event) => onMethodChange(event.target.value as HttpMethodInput)}
          >
            {HTTP_METHODS.map((value) => (
              <option key={value} value={value} data-method={value}>
                {value.toUpperCase()}
              </option>
            ))}
          </Select>
        ) : (
          <button type="button" className={`rw-endpoint-method ${methodClass}`} disabled>
            {protocol === 'websocket' ? 'WS' : 'GraphQL'}
          </button>
        )}
        <label className="rw-visually-hidden" htmlFor="endpoint-url">
          {t('endpointBar.endpointLabel')}
        </label>
        <div className="rw-endpoint-url">
          <TemplateHighlightedField
            id="endpoint-url"
            fieldClassName="ui-input ui-input--mono rw-endpoint-input"
            value={endpointUrl}
            onChange={onEndpointUrlChange}
            variables={environmentVariables}
            variableDocs={pathParameterDocs}
            highlightRouteParams={protocol === 'rest'}
            routeParams={routeParams}
            onUpdateRouteParamValue={onUpdateRouteParamValue}
            onPaste={handlePaste}
            readOnly={isImportingCommand}
          />
          {isImportingCommand && (
            <div className="rw-endpoint-importing" role="status" aria-live="polite">
              <Spinner size={13} />
              {t('endpointBar.importingCommand')}
            </div>
          )}
        </div>
        {protocol === 'grpc' && grpcSchemaControls}
      </div>
      {isSending && protocol === 'websocket' && websocketOpen ? (
        <Button className="rw-endpoint-action" variant="danger" size="sm" onClick={onDisconnect ?? onCancel}>
          {t('websocket.disconnect')}
        </Button>
      ) : isSending ? (
        <Button className="rw-endpoint-action" variant="danger" size="sm" onClick={onCancel} aria-busy>
          <span className="rw-endpoint-action-content">
            <Spinner size={13} />
            <span className="rw-endpoint-action-label">{t('common.cancel')}</span>
          </span>
        </Button>
      ) : (
        <div className={`rw-endpoint-send-group${sendOnly ? ' rw-endpoint-send-group--grpc' : ''}`}>
          <Button className={`rw-endpoint-action${sendOnly ? '' : ' rw-endpoint-action--split'}`} variant="primary" size="sm" onClick={onSend} disabled={isImportingCommand}>
            {actionLabel ?? (protocol === 'websocket' ? t('websocket.connect') : t('endpointBar.send'))}
          </Button>
          {/* Saving the response to a file is an HTTP option. */}
          {!sendOnly && <SendOptionsMenu onSendAndDownload={onSendAndDownload} disabled={isImportingCommand} />}
        </div>
      )}
      {isImportingCommand && (
        <div className="rw-endpoint-loading-bar">
          <LoadingBar />
        </div>
      )}
    </div>
  )
}

/** Arrow beside Send, with the less common ways to send. */
function SendOptionsMenu({ onSendAndDownload, disabled = false }: { onSendAndDownload: () => void; disabled?: boolean }) {
  const { t } = useLanguage()
  const [isOpen, setIsOpen] = useState(false)
  const close = useCallback(() => setIsOpen(false), [])

  // Disabling the control (e.g. during command import) also closes its menu.
  if (disabled && isOpen) setIsOpen(false)

  return (
    <OptionsMenu
      label={t('endpointBar.moreSendOptions')}
      isOpen={isOpen}
      onToggle={() => setIsOpen((current) => !current)}
      onClose={close}
      disabled={disabled}
      menuPortal
      buttonClassName="ui-button ui-button--primary ui-button--sm rw-endpoint-send-options"
      icon={<ChevronDownIcon size={12} />}
    >
      <MenuItem
        label={t('endpointBar.downloadResponse')}
        onSelect={() => {
          close()
          onSendAndDownload()
        }}
      />
    </OptionsMenu>
  )
}
