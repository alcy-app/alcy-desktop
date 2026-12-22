import { useId, useMemo, useState } from 'react'
import { useLanguage } from '../../../shared/i18n/use-language'
import { Button } from '../../../shared/ui/Button'
import { Checkbox } from '../../../shared/ui/Checkbox'
import { Field } from '../../../shared/ui/Field'
import { IconButton } from '../../../shared/ui/IconButton'
import { InlineEditInput } from '../../../shared/ui/InlineEditInput'
import { Input } from '../../../shared/ui/Input'
import { Modal } from '../../../shared/ui/Modal'
import { PlusIcon, TrashIcon } from '../../../shared/ui/icons'
import { Tabs } from '../../../shared/ui/Tabs'
import type { AuthenticationInput } from '../../../bindings/execute-graphql-request'
import type { ScopedVariableDto } from '../../../bindings/list-collections'
import { toAuthenticationInput, toAuthorizationState } from '../authorization-state'
import type { EffectiveVariable, NodeScripts, VariableSource } from '../collection-tree'
import type { AuthorizationState } from '../request-workbench.types'
import { VariableEditingContext, useVariableEditing } from '../variable-editing-context'
import type { VariableEditing } from '../variable-editing-context'
import { AuthorizationPanel } from './AuthorizationPanel'
import { ScriptsPanel, type ScriptsLock } from './ScriptsPanel'
import './node-settings-modal.css'

export type NodeSettingsTab = 'authentication' | 'variables' | 'scripts'

interface NodeSettingsModalProps {
  kind: 'collection' | 'folder'
  nodeId: string
  name: string
  initialTab?: NodeSettingsTab
  authentication: AuthenticationInput
  variables: ScopedVariableDto[]
  /** Scripts the requests inside inherit (ADR 0085). */
  scripts: NodeScripts
  /** Set while the scripts do not run; they are read-only until trusted. */
  scriptsLock?: ScriptsLock | null
  /** Variables from the active environment and ancestors, combined with the draft variables
   * for `{{variable}}` highlighting and suggestions in authentication fields. */
  environmentVariables: EffectiveVariable[]
  onSave: (settings: { name: string; authentication: AuthenticationInput; variables: ScopedVariableDto[]; scripts: NodeScripts }) => void
  onClose: () => void
}

const IDLE = { status: 'idle' } as const

interface VariableDraft {
  id: string
  name: string
  value: string
}

type VariablesError = { kind: 'emptyName' } | { kind: 'invalidName' | 'duplicate'; name: string } | null

/** Applies the backend's name rules and per-scope uniqueness while skipping blank rows. */
function validateVariables(rows: VariableDraft[]): VariablesError {
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.name.trim() === '') {
      if (row.value !== '') return { kind: 'emptyName' }
      continue
    }
    if (row.name.includes('{') || row.name.includes('}')) return { kind: 'invalidName', name: row.name }
    if (seen.has(row.name)) return { kind: 'duplicate', name: row.name }
    seen.add(row.name)
  }
  return null
}

function toDrafts(variables: ScopedVariableDto[]): VariableDraft[] {
  return variables.map((variable) => ({ id: crypto.randomUUID(), ...variable }))
}

/** Edits a collection or folder's name and what its requests inherit: authentication, variables (ADR 0031) and scripts. */
export function NodeSettingsModal({
  kind,
  nodeId,
  name,
  initialTab = 'authentication',
  authentication,
  variables,
  scripts,
  scriptsLock = null,
  environmentVariables,
  onSave,
  onClose,
}: NodeSettingsModalProps) {
  const { t } = useLanguage()
  const fieldId = useId()
  const [draftName, setDraftName] = useState(name)
  const [authorization, setAuthorization] = useState<AuthorizationState>(() => toAuthorizationState(authentication))
  const [variableRows, setVariableRows] = useState<VariableDraft[]>(() => toDrafts(variables))
  const [draftScripts, setDraftScripts] = useState(scripts)
  const [activeTab, setActiveTab] = useState<NodeSettingsTab>(initialTab)
  const variablesError = validateVariables(variableRows)
  const canSave = draftName.trim().length > 0 && variablesError === null

  const updateRow = (id: string, patch: Partial<Omit<VariableDraft, 'id'>>) =>
    setVariableRows((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)))

  // Authentication fields use draft variables from this collection or folder.
  const draftSource = useMemo<VariableSource>(() => ({ nodeId, kind, name: draftName }), [nodeId, kind, draftName])
  const fieldVariables = useMemo(() => {
    const merged = new Map<string, EffectiveVariable>(environmentVariables.map((variable) => [variable.name, variable]))
    for (const row of variableRows) {
      if (row.name.trim() !== '') merged.set(row.name, { name: row.name, value: row.value, sensitive: false, source: draftSource })
    }
    return [...merged.values()]
  }, [environmentVariables, variableRows, draftSource])

  // The hover card edits this scope's draft until save. Other edits go to the environment or ancestor that defines the variable.
  const outerEditing = useVariableEditing()
  const editing = useMemo<VariableEditing | null>(() => {
    if (!outerEditing) return null
    return {
      canCreate: outerEditing.canCreate,
      setValue: (variableName, value, source) => {
        if (source?.nodeId !== nodeId) {
          outerEditing.setValue(variableName, value, source)
          return
        }
        setVariableRows((rows) => rows.map((row) => (row.name === variableName ? { ...row, value } : row)))
      },
    }
  }, [outerEditing, nodeId])

  const submit = () => {
    if (!canSave) return
    onSave({
      name: draftName.trim(),
      authentication: toAuthenticationInput(authorization),
      variables: variableRows.filter((row) => row.name.trim() !== '').map(({ name: variableName, value }) => ({ name: variableName, value })),
      scripts: draftScripts,
    })
    onClose()
  }

  const errorMessage =
    variablesError === null
      ? null
      : variablesError.kind === 'emptyName'
        ? t('collections.manageVariablesEmptyName')
        : t(variablesError.kind === 'duplicate' ? 'collections.manageVariablesDuplicate' : 'collections.manageVariablesInvalidName', {
            name: variablesError.name,
          })

  const scriptCount = [draftScripts.preRequestScript, draftScripts.postResponseScript].filter((script) => script.trim() !== '').length
  const panelProps = {
    className: 'node-settings-section',
    id: `tabpanel-${fieldId}-${activeTab}`,
    role: 'tabpanel',
    'aria-labelledby': `tab-${fieldId}-${activeTab}`,
  }

  return (
    <Modal
      title={t(kind === 'collection' ? 'collections.manageCollectionModalTitle' : 'collections.manageFolderModalTitle')}
      closeAriaLabel={t('collections.closeModalAria')}
      onClose={onClose}
      className="ui-modal--form ui-modal--md node-settings-modal"
    >
      {(requestClose) => (
        <VariableEditingContext value={editing}>
          <Field label={t('common.name')} htmlFor={`${fieldId}-name`}>
            <Input
              id={`${fieldId}-name`}
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') submit()
              }}
              autoFocus
            />
          </Field>

          <Tabs<NodeSettingsTab>
            ariaLabel={t(kind === 'collection' ? 'collections.manageCollectionModalTitle' : 'collections.manageFolderModalTitle')}
            idPrefix={`${fieldId}-`}
            activeTab={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: 'authentication', label: t('collections.manageAuthenticationSection') },
              { id: 'variables', label: t('collections.manageVariablesSection'), badge: variableRows.length, badgeTone: 'neutral' },
              { id: 'scripts', label: t('collections.manageScriptsSection'), badge: scriptCount, badgeTone: 'neutral' },
            ]}
          />

          {activeTab === 'authentication' && <section {...panelProps}>
            <p className="ui-modal-description">{t('collections.manageAuthenticationDescription')}</p>
            <AuthorizationPanel
              idPrefix="node-authorization"
              authorization={authorization}
              onChange={(patch) => setAuthorization((current) => ({ ...current, ...patch }))}
              environmentVariables={fieldVariables}
            />
          </section>}

          {activeTab === 'variables' && <section {...panelProps}>
            <p className="ui-modal-description">{t('collections.manageVariablesDescription')}</p>
            {variableRows.length > 0 && (
              <table className="node-variables-table">
                <thead>
                  <tr>
                    <th scope="col">{t('environments.variableColumn')}</th>
                    <th scope="col">{t('common.value')}</th>
                    <th scope="col">
                      <span className="rw-visually-hidden">{t('common.remove')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {variableRows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <label className="rw-visually-hidden" htmlFor={`${fieldId}-var-name-${row.id}`}>
                          {t('environments.variableNameLabel')}
                        </label>
                        <InlineEditInput
                          id={`${fieldId}-var-name-${row.id}`}
                          spellCheck={false}
                          value={row.name}
                          onChange={(event) => updateRow(row.id, { name: event.target.value })}
                          placeholder={t('environments.namePlaceholder')}
                        />
                      </td>
                      <td>
                        <label className="rw-visually-hidden" htmlFor={`${fieldId}-var-value-${row.id}`}>
                          {t('environments.variableValueLabel')}
                        </label>
                        <InlineEditInput
                          id={`${fieldId}-var-value-${row.id}`}
                          spellCheck={false}
                          value={row.value}
                          onChange={(event) => updateRow(row.id, { value: event.target.value })}
                          placeholder={t('environments.valuePlaceholder')}
                        />
                      </td>
                      <td>
                        <IconButton
                          icon={<TrashIcon size={13} />}
                          label={t('environments.removeVariableAria', { name: row.name || t('common.unnamed') })}
                          onClick={() => setVariableRows((rows) => rows.filter((candidate) => candidate.id !== row.id))}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div>
              <Button
                variant="ghost"
                onClick={() => setVariableRows((rows) => [...rows, { id: crypto.randomUUID(), name: '', value: '' }])}
              >
                <PlusIcon size={12} />
                {t('environments.addVariableButton')}
              </Button>
            </div>
          </section>}

          {activeTab === 'scripts' && <section {...panelProps}>
            <p className="ui-modal-description">{t('collections.manageScriptsDescription')}</p>
            <div className="node-settings-scripts">
              <ScriptsPanel
                idPrefix={`${fieldId}-script-`}
                preRequestScript={draftScripts.preRequestScript}
                postResponseScript={draftScripts.postResponseScript}
                onPreRequestScriptChange={(preRequestScript) => setDraftScripts((current) => ({ ...current, preRequestScript }))}
                onPostResponseScriptChange={(postResponseScript) => setDraftScripts((current) => ({ ...current, postResponseScript }))}
                execution={IDLE}
                lock={scriptsLock}
              />
            </div>
            {kind === 'collection' && (
              <label className="node-settings-check">
                <Checkbox
                  checked={draftScripts.postScriptOrder === 'innerFirst'}
                  disabled={scriptsLock !== null}
                  onChange={(event) => setDraftScripts((current) => ({ ...current, postScriptOrder: event.target.checked ? 'innerFirst' : '' }))}
                />
                <span>{t('collections.managePostInnerFirst')}</span>
              </label>
            )}
          </section>}

          {/* Outside the tabs: an error in the variables blocks saving from any of them. */}
          {errorMessage && (
            <p className="node-settings-error" role="alert">
              {errorMessage}
            </p>
          )}

          <div className="ui-modal-actions">
            <Button variant="ghost" onClick={requestClose}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={submit} disabled={!canSave}>
              {t('collections.manageSaveButton')}
            </Button>
          </div>
        </VariableEditingContext>
      )}
    </Modal>
  )
}
