import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { cancelVersionControlOperation } from '../../bindings/cancel-version-control-operation'
import { getStructuredFileChanges } from '../../bindings/get-structured-file-changes'
import type { ChangedItemDto, FileState, FileStatusDto, StructuredFileChangesDto } from '../../bindings/version-control-types'
import { versionControlErrorMessage } from '../../shared/version-control-error-message'
import { useLanguage } from '../../shared/i18n/use-language'
import { Button } from '../../shared/ui/Button'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, DiscardIcon, FlowIcon, FolderIcon, GitIcon, MockServerIcon, MonitorIcon, RefreshIcon, SendIcon, Spinner, VariablesIcon } from '../../shared/ui/icons'
import { IconButton } from '../../shared/ui/IconButton'
import { Input } from '../../shared/ui/Input'
import { InlineAlert } from '../../shared/ui/InlineAlert'
import { Modal } from '../../shared/ui/Modal'
import { useTooltip } from '../../shared/ui/use-tooltip'
import { GitHistory } from './GitHistory'
import { GitActionsMenu, GitAddRemoteButton, GitBranchSelect, GitMergeBanner } from './GitWorkspace'
import { useGitState } from './use-git-state'
import { GitLinkForm } from './GitLinkForm'
import { DiffView } from './DiffView'
import { fileLabel, itemKindLabelKey, supportsPartialFormat } from './file-labels'
import { FEATURE_FLAGS } from '../../shared/feature-flags'
import type { LinkParams, VersionControl } from './use-version-control'
import './version-control.css'

const DETAIL_PAGE_SIZE = 200
const STATE_MARKERS: Record<FileState, string> = { clean: '', localAdded: 'A', localModified: 'M', localDeleted: 'D', remoteChanged: '↓', conflict: '!' }

type SectionKind = 'upcoming' | 'staged' | 'changes'
type CollapsibleSection = 'conflicts' | SectionKind

type DetailEntry = { key: string; value: StructuredFileChangesDto }
/** A discard waiting for confirmation: `itemIds` empty discards the whole file. */
type DiscardRequest = { fileName: string; itemIds: string[]; expectedLocalRevision: string | null; description: string }
type DetailRequest = { key: string; operationId: string; promise: Promise<StructuredFileChangesDto | null> }

export interface VersionReviewTarget {
  fileName: string
  fileLabel: string
  changes: StructuredFileChangesDto
  item: ChangedItemDto | null
  direction?: 'outgoing' | 'incoming'
  /** What a past commit changed: compared with its parent, not with the working copy. */
  historical?: boolean
}

interface VersionControlPanelProps {
  rootPath: string
  vc: VersionControl
  onClose?: () => void
  /** Opens the settings; `git` goes straight to the git author. */
  onOpenSettings: (category?: 'git') => void
  onReview?: (target: VersionReviewTarget) => void
  onCloseReview?: () => void
  onPull: () => void
  onResolveConflict: (fileName: string, changes: StructuredFileChangesDto) => void
  embedded?: boolean
}

export function VersionControlPanel(props: VersionControlPanelProps) {
  const { t } = useLanguage()
  const body = !props.vc.linkLoaded ? (
    <p className="vc-muted" role="status">{t('vc.panel.loading')}</p>
  ) : props.vc.link === null ? (
    <LinkWorkspaceChooser vc={props.vc} />
  ) : <LinkedView {...props} />

  if (props.embedded) {
    // In the sidebar the linked view pins its repository header over a scrolling
    // body; the other states (loading, no account, link form) scroll as a whole.
    const linked = props.vc.linkLoaded && props.vc.link !== null
    return <div className="vc-sidebar-panel sidebar-panel-layout">{linked ? body : <div className="sidebar-panel-scroll">{body}</div>}</div>
  }
  return <Modal title={t('vc.panel.title')} closeAriaLabel={t('vc.panel.close')} onClose={props.onClose ?? (() => {})} className="vc-modal">{body}</Modal>
}

/** A workspace without git yet: only the action that starts it. */
function LinkWorkspaceChooser({ vc }: { vc: VersionControl }) {
  const { t } = useLanguage()
  return <GitLinkForm
    busy={vc.busy === 'link'}
    error={vc.error ? versionControlErrorMessage(vc.error, t) : null}
    onSubmit={(params: LinkParams) => void vc.linkTo(params)}
  />
}

function LinkedView({ rootPath, vc, onOpenSettings, onReview, onCloseReview, onPull, onResolveConflict }: VersionControlPanelProps) {
  const { t } = useLanguage()
  const [detailEntries, setDetailEntries] = useState<Record<string, DetailEntry>>({})
  const [detailLoading, setDetailLoading] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Set<CollapsibleSection>>(new Set())
  const [loadError, setLoadError] = useState<{ key: string; message: string } | null>(null)
  const [pendingDiscard, setPendingDiscard] = useState<DiscardRequest | null>(null)
  const [inlineReview, setInlineReview] = useState<{ name: string; direction: 'outgoing' | 'incoming' } | null>(null)
  const gitEntry = useGitState(rootPath, vc.link !== null, `${vc.gitVersion}:${vc.statusVersion}`)
  const gitState = gitEntry?.state ?? null
  const detailRequests = useRef(new Map<string, DetailRequest>())
  const detailFiles = useMemo(() => vc.files.filter((file) => file.state !== 'clean'), [vc.files])
  const detailKeys = useMemo(() => Object.fromEntries(detailFiles.map((file) => [
    file.name,
    `${rootPath}:${file.name}:${file.state}:${file.localRevision ?? `status-${vc.statusVersion}`}:${file.remoteRevision ?? ''}`,
  ])), [detailFiles, rootPath, vc.statusVersion])
  const details = useMemo(() => Object.fromEntries(Object.entries(detailEntries)
    .filter(([name, entry]) => entry.key === detailKeys[name])
    .map(([name, entry]) => [name, entry.value])), [detailEntries, detailKeys])

  const loadDetail = useCallback((fileName: string): Promise<StructuredFileChangesDto | null> => {
    const detailKey = detailKeys[fileName] ?? `${rootPath}:${fileName}:unknown`
    const cached = detailEntries[fileName]
    if (cached?.key === detailKey) return Promise.resolve(cached.value)
    const requestKey = `${detailKey}:request`
    const active = detailRequests.current.get(fileName)
    if (active?.key === requestKey) return active.promise
    if (active) void cancelVersionControlOperation(active.operationId)
    const operationId = crypto.randomUUID()
    setDetailLoading((current) => new Set(current).add(requestKey))
    const fileStatus = vc.files.find((file) => file.name === fileName)
    const promise = getStructuredFileChanges(rootPath, operationId, fileName, fileStatus?.remoteRevision, fileStatus?.localRevision).then((result) => {
      setDetailLoading((loading) => {
        const next = new Set(loading)
        next.delete(requestKey)
        return next
      })
      const current = detailRequests.current.get(fileName)
      if (current?.key !== requestKey) return null
      detailRequests.current.delete(fileName)
      if (!result.ok) {
        if (result.error.kind !== 'cancelled') setLoadError({ key: detailKey, message: versionControlErrorMessage(result.error, t) })
        return null
      }
      setLoadError((error) => error?.key === detailKey ? null : error)
      setDetailEntries((entries) => ({ ...entries, [fileName]: { key: detailKey, value: result.value } }))
      vc.reconcileStaged(result.value)
      return result.value
    })
    detailRequests.current.set(fileName, { key: requestKey, operationId, promise })
    return promise
  }, [detailEntries, detailKeys, rootPath, t, vc])

  useEffect(() => {
    for (const [name, request] of detailRequests.current) {
      const expected = `${detailKeys[name]}:request`
      if (request.key !== expected) {
        void cancelVersionControlOperation(request.operationId)
        detailRequests.current.delete(name)
      }
    }
  }, [detailKeys])

  useEffect(() => {
    const requests = detailRequests.current
    return () => {
      for (const request of requests.values()) void cancelVersionControlOperation(request.operationId)
    }
  }, [rootPath])

  const loadingDetailNames = useMemo(() => new Set(detailFiles
    .filter((file) => detailLoading.has(`${detailKeys[file.name]}:request`))
    .map((file) => file.name)), [detailFiles, detailKeys, detailLoading])
  // Staged files need their detail to split items between sections, and files
  // with a structured format need it to know whether any change can be listed
  // on its own — the disclosure arrow only shows once that is known.
  const eagerDetailNames = [...new Set([
    ...Object.keys(vc.staged),
    ...detailFiles.filter((file) => file.state !== 'conflict' && supportsPartialFormat(file.name)).map((file) => file.name),
  ])].sort().join('|')
  useEffect(() => {
    if (eagerDetailNames === '') return
    for (const name of eagerDetailNames.split('|')) void loadDetail(name)
  }, [loadDetail, eagerDetailNames])

  if (!vc.link) return null
  const localFiles = vc.files.filter((file) => ['localAdded', 'localModified', 'localDeleted'].includes(file.state))
  const upcomingFiles = vc.files.filter((file) => file.state === 'remoteChanged')
  const conflicts = vc.files.filter((file) => file.state === 'conflict')
  const stagedFiles = localFiles.filter((file) => vc.staged[file.name])
  const changedFiles = localFiles.filter((file) => {
    const selection = vc.staged[file.name]
    if (!selection) return true
    if (selection.wholeFile) return false
    const detail = details[file.name]
    return !detail || detail.items.some((item) => !selection.itemIds.includes(item.id))
  })
  const working = vc.busy !== null
  // A pending git merge is finished from its banner, not with a commit.
  const merging = gitState?.merge != null
  const canPush = vc.stagedSelections.length > 0 && conflicts.length === 0 && vc.message.trim() !== '' && !working
  const closeReview = () => {
    setInlineReview(null)
    onCloseReview?.()
  }
  const push = async () => {
    const result = await vc.push(vc.message, vc.stagedSelections)
    if (result.ok) closeReview()
  }
  const toggleSection = (kind: CollapsibleSection) => setCollapsed((current) => {
    const next = new Set(current)
    if (next.has(kind)) next.delete(kind)
    else next.add(kind)
    return next
  })
  const openReview = async (file: FileStatusDto, item: ChangedItemDto | null, direction: 'outgoing' | 'incoming') => {
    const detail = details[file.name] ?? await loadDetail(file.name)
    if (!detail) return
    if (onReview) onReview({ fileName: file.name, fileLabel: fileLabel(file.name, t), changes: detail, item, direction })
    else setInlineReview({ name: file.name, direction })
  }
  const toggleFile = (name: string) => setExpanded((current) => toggleSet(current, name))
  const openConflict = async (file: FileStatusDto) => {
    const detail = details[file.name] ?? await loadDetail(file.name)
    if (detail) onResolveConflict(file.name, detail)
  }
  const stageItemWithDependencies = async (detail: StructuredFileChangesDto, itemId: string) => {
    const item = detail.items.find((candidate) => candidate.id === itemId)
    if (!item || item.dependencies.length === 0) {
      vc.stageItem(detail, itemId, details)
      return
    }
    const loaded = await Promise.all(localFiles.map((file) => loadDetail(file.name)))
    const completeDetails = { ...details }
    for (const candidate of loaded) if (candidate) completeDetails[candidate.name] = candidate
    vc.stageItem(detail, itemId, completeDetails)
  }

  const confirmDiscard = async () => {
    if (!pendingDiscard) return
    setPendingDiscard(null)
    const result = await vc.discard(pendingDiscard.fileName, pendingDiscard.itemIds, pendingDiscard.expectedLocalRevision)
    if (result.ok) closeReview()
  }
  // Discarding during a pending merge would rewrite files the merge is about to commit.
  const onDiscard = merging ? undefined : setPendingDiscard

  const commitPlaceholder = gitState ? t('vc.git.commitPlaceholder', { branch: gitState.branch }) : t('vc.commit.messagePlaceholder')

  return <div className="vc-linked">
    <div className="vc-repository">
      {gitState ? <GitBranchSelect rootPath={rootPath} vc={vc} state={gitState} /> : <div className="vc-repository-name"><GitIcon size={15} /><span>Git</span></div>}
      <div className="vc-repository-actions">
        {gitState?.remote !== null && <IconButton icon={vc.checking ? <Spinner size={13} /> : <RefreshIcon size={13} />} label={t('vc.action.refresh')} disabled={working} onClick={() => void vc.refresh()} />}
        {gitState?.remote === null && <GitAddRemoteButton rootPath={rootPath} vc={vc} state={gitState} />}
        {gitState && <GitActionsMenu rootPath={rootPath} vc={vc} state={gitState} label={t('vc.action.more')} onUnlink={() => void vc.unlink()} />}
      </div>
    </div>

    <div className="vc-linked-body vc-linked-body--git">
      <div className="vc-linked-changes">
      {gitEntry?.error && <InlineAlert>{versionControlErrorMessage(gitEntry.error, t)}</InlineAlert>}
      {gitState?.merge && <GitMergeBanner rootPath={rootPath} vc={vc} label={gitState.merge.label} onCompleted={closeReview} />}
      {!merging && <Input className="vc-commit-message" id="vc-commit-message" value={vc.message} aria-label={t('vc.commit.messageLabel')} placeholder={commitPlaceholder} disabled={working} onChange={(event) => vc.setMessage(event.target.value)} onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && canPush) void push() }} />}
      {!merging && <Button className="vc-primary-action" isLoading={vc.busy === 'push'} disabled={!canPush} onClick={() => void push()}><CheckIcon size={13} />{t('vc.action.commit')}</Button>}

      {vc.error && <InlineAlert>{versionControlErrorMessage(vc.error, t)}</InlineAlert>}
      {vc.error?.kind === 'gitIdentityMissing' && <Button variant="ghost" onClick={() => onOpenSettings('git')}>{t('vc.git.configureAuthor')}</Button>}
      {loadError && Object.values(detailKeys).includes(loadError.key) && <InlineAlert>{loadError.message}</InlineAlert>}
      {vc.notice && <p className="vc-notice" role="status">{vc.notice}</p>}

      {conflicts.length > 0 && <section className="vc-change-section vc-change-section--conflicts">
        <header className="vc-section-header"><button type="button" onClick={() => toggleSection('conflicts')} aria-expanded={!collapsed.has('conflicts')}>{collapsed.has('conflicts') ? <ChevronRightIcon /> : <ChevronDownIcon />}<h3>{t('vc.sections.conflicts')} <span>{conflicts.length}</span></h3></button></header>
        {!collapsed.has('conflicts') && conflicts.map((file) => <div className="vc-conflict-row" key={file.name}>
          <button type="button" className="vc-tree-label" onClick={() => void openReview(file, null, 'outgoing')}><span>{fileLabel(file.name, t)}</span><small>{file.name}</small></button>
          <Button variant="ghost" disabled={working || loadingDetailNames.has(file.name)} onClick={() => void openConflict(file)}>{t('vc.resolve.open')}</Button>
        </div>)}
      </section>}

      {upcomingFiles.length > 0 && <ChangeSection kind="upcoming" files={upcomingFiles} details={details} detailLoading={loadingDetailNames} expanded={expanded} collapsed={collapsed.has('upcoming')} vc={vc} onToggle={() => toggleSection('upcoming')} onToggleFile={toggleFile} onLoadDetail={loadDetail} onStageItem={stageItemWithDependencies} onReview={openReview} onPull={onPull} />}
      {stagedFiles.length > 0 && <ChangeSection kind="staged" files={stagedFiles} details={details} detailLoading={loadingDetailNames} expanded={expanded} collapsed={collapsed.has('staged')} vc={vc} onToggle={() => toggleSection('staged')} onToggleFile={toggleFile} onLoadDetail={loadDetail} onStageItem={stageItemWithDependencies} onReview={openReview} onDiscard={onDiscard} />}
      {changedFiles.length > 0 && <ChangeSection kind="changes" files={changedFiles} details={details} detailLoading={loadingDetailNames} expanded={expanded} collapsed={collapsed.has('changes')} vc={vc} onToggle={() => toggleSection('changes')} onToggleFile={toggleFile} onLoadDetail={loadDetail} onStageItem={stageItemWithDependencies} onReview={openReview} onDiscard={onDiscard} />}

      {vc.summary === 'clean' && !vc.checking && conflicts.length === 0 && upcomingFiles.length === 0 && localFiles.length === 0 && <p className="vc-clean-state">{t('vc.changes.empty')}</p>}
      {pendingDiscard && <ConfirmDialog
        title={t('vc.discard.title')}
        description={pendingDiscard.description}
        confirmLabel={t('vc.discard.action')}
        cancelLabel={t('vc.cancel')}
        closeAriaLabel={t('vc.cancel')}
        onCancel={() => setPendingDiscard(null)}
        onConfirm={() => void confirmDiscard()}
      />}
      {inlineReview && <DiffView rootPath={rootPath} fileName={inlineReview.name} version={vc.files} remoteRevision={vc.files.find((file) => file.name === inlineReview.name)?.remoteRevision} direction={inlineReview.direction} onClose={closeReview} />}
      </div>
      {gitState && <GitHistory rootPath={rootPath} vc={vc} state={gitState} onReview={onReview} onRestored={closeReview} reloadKey={`${vc.gitVersion}:${gitState.branch}:${vc.files.map((file) => `${file.name}:${file.remoteRevision ?? ''}`).join('|')}`} />}
    </div>
  </div>
}

interface ChangeSectionProps {
  kind: SectionKind
  files: FileStatusDto[]
  details: Record<string, StructuredFileChangesDto>
  detailLoading: Set<string>
  expanded: Set<string>
  collapsed: boolean
  vc: VersionControl
  onToggle: () => void
  onToggleFile: (name: string) => void
  onLoadDetail: (name: string) => Promise<StructuredFileChangesDto | null>
  onStageItem: (detail: StructuredFileChangesDto, itemId: string) => Promise<void>
  onReview: (file: FileStatusDto, item: ChangedItemDto | null, direction: 'outgoing' | 'incoming') => void
  onPull?: () => void
  /** Asks to discard changes; absent where they cannot be discarded. */
  onDiscard?: (request: DiscardRequest) => void
}

function ChangeSection({ kind, files, details, detailLoading, expanded, collapsed, vc, onToggle, onToggleFile, onLoadDetail, onStageItem, onReview, onPull, onDiscard }: ChangeSectionProps) {
  const { t } = useLanguage()
  const direction = kind === 'upcoming' ? 'incoming' : 'outgoing'
  return <section className={`vc-change-section vc-change-section--${kind}`}>
    <header className="vc-section-header">
      <button type="button" onClick={onToggle} aria-expanded={!collapsed}>{collapsed ? <ChevronRightIcon /> : <ChevronDownIcon />}<h3>{t(`vc.sections.${kind}`)} <span>{files.length}</span></h3></button>
      {kind === 'upcoming' && files.length > 0 && <button type="button" className="vc-section-action" onClick={onPull}>{t('vc.upcoming.review')}</button>}
      {kind === 'staged' && files.length > 0 && <button type="button" className="vc-section-action" onClick={() => files.forEach((file) => vc.unstageFile(file.name, details))}>{t('vc.stage.unstageAll')}</button>}
      {kind === 'changes' && files.length > 0 && <button type="button" className="vc-section-action" onClick={() => void Promise.all(files.map((file) => onLoadDetail(file.name))).then((loaded) => loaded.forEach((detail) => detail && vc.stageFile(detail)))}>{t('vc.stage.stageAll')}</button>}
    </header>
    {!collapsed && (files.length === 0 ? <p className="vc-section-empty">{t(`vc.sections.${kind}Empty`)}</p> : <ul className="vc-change-tree" aria-label={t('vc.changes.listAria')}>
      {files.map((file) => <ChangeFile key={file.name} kind={kind} file={file} detail={details[file.name]} detailLoading={detailLoading.has(file.name)} allDetails={details} selection={vc.staged[file.name]} expanded={expanded.has(file.name)} vc={vc} onLoadDetail={onLoadDetail} onStageItem={onStageItem} onToggle={() => onToggleFile(file.name)} onReview={(item) => onReview(file, item, direction)} onDiscard={onDiscard} />)}
    </ul>)}
  </section>
}

function ChangeFile({ kind, file, detail, detailLoading, allDetails, selection, expanded, vc, onLoadDetail, onStageItem, onToggle, onReview, onDiscard }: {
  kind: SectionKind
  file: FileStatusDto
  detail?: StructuredFileChangesDto
  detailLoading: boolean
  allDetails: Record<string, StructuredFileChangesDto>
  selection?: VersionControl['staged'][string]
  expanded: boolean
  vc: VersionControl
  onLoadDetail: (name: string) => Promise<StructuredFileChangesDto | null>
  onStageItem: (detail: StructuredFileChangesDto, itemId: string) => Promise<void>
  onToggle: () => void
  onReview: (item: ChangedItemDto | null) => void
  onDiscard?: (request: DiscardRequest) => void
}) {
  const { t } = useLanguage()
  const pageKey = `${detail?.localRevision ?? ''}:${detail?.remoteRevision ?? ''}`
  const [page, setPage] = useState({ key: pageKey, count: DETAIL_PAGE_SIZE })
  const visibleCount = page.key === pageKey ? page.count : DETAIL_PAGE_SIZE
  const stagedIds = new Set(selection?.itemIds ?? [])
  const inSection = (item: ChangedItemDto) => kind === 'upcoming' || (kind === 'staged' ? selection?.wholeFile || stagedIds.has(item.id) : !selection?.wholeFile && !stagedIds.has(item.id))
  const items = detail?.items.filter(inSection) ?? []
  const visibleItems = items.slice(0, visibleCount)
  const canExpand = Boolean(detail?.supportsPartial && items.length > 0)
  const action = kind === 'upcoming' ? null : kind === 'staged'
    ? <StageButton label={t('vc.stage.unstageFile', { file: file.name })} onClick={() => vc.unstageFile(file.name, allDetails)}>−</StageButton>
    : <StageButton label={t('vc.stage.stageFile', { file: file.name })} disabled={detailLoading} onClick={() => void onLoadDetail(file.name).then((loaded) => loaded && vc.stageFile(loaded))}>+</StageButton>
  const discardable = onDiscard !== undefined && kind !== 'upcoming'
  // A file split between the staged and changes sections discards only the
  // items listed here; otherwise the whole file goes back as committed.
  const discardFile = () => void onLoadDetail(file.name).then((loaded) => {
    const listed = loaded?.supportsPartial && file.state !== 'localDeleted' ? loaded.items.filter(inSection) : []
    const partial = loaded !== null && listed.length > 0 && listed.length < loaded.items.length
    onDiscard?.({
      fileName: file.name,
      itemIds: partial ? listed.map((item) => item.id) : [],
      expectedLocalRevision: loaded?.localRevision ?? file.localRevision ?? null,
      description: partial
        ? t('vc.discard.confirmFileItems', { count: listed.length, file: fileLabel(file.name, t) })
        : t('vc.discard.confirmFile', { file: fileLabel(file.name, t) }),
    })
  })
  const discardItem = (loaded: StructuredFileChangesDto, item: ChangedItemDto) => onDiscard?.({
    fileName: file.name,
    itemIds: [item.id],
    expectedLocalRevision: loaded.localRevision,
    description: t('vc.discard.confirmItem', { item: item.label }),
  })
  const disclosureLabel = t(expanded ? 'vc.changes.collapseFile' : 'vc.changes.expandFile', { file: file.name })
  const disclosureTooltip = useTooltip(disclosureLabel)

  return <li className="vc-tree-file">
    <div className="vc-tree-file-row">
      {canExpand
        ? <><button type="button" className="vc-disclosure" aria-label={disclosureLabel} {...disclosureTooltip.triggerProps} onClick={onToggle}>{expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}</button>{disclosureTooltip.tooltip}</>
        : <span className="vc-disclosure-spacer" aria-hidden="true" />}
      <button type="button" className="vc-tree-label" onClick={() => onReview(null)}><span>{fileLabel(file.name, t)}</span><small className="vc-file-name">{file.name}</small></button>
      <span className="vc-file-badge" data-state={file.state}>{STATE_MARKERS[file.state]}</span>
      {kind !== 'upcoming' && <span className="vc-row-actions">
        {discardable && <StageButton label={t('vc.discard.file', { file: fileLabel(file.name, t) })} disabled={vc.busy !== null || detailLoading} onClick={discardFile}><DiscardIcon size={13} /></StageButton>}
        {action}
      </span>}
    </div>
    {canExpand && expanded && detail && <ul className="vc-tree-items">{visibleItems.map((item) => <li key={item.id}>
      <button type="button" className="vc-tree-item-label" onClick={() => onReview(item)}><span className="vc-tree-item-icon">{entityIcon(item.itemKind)}</span><span className="vc-tree-item-copy"><span>{item.label}</span><small>{t(itemKindLabelKey(item.itemKind))} · {t(`vc.change.${item.changeKind}`)}</small>{item.dependencies.length > 0 && <em>{t('vc.stage.includesDependencies', { count: item.dependencies.length })}</em>}</span></button>
      {kind !== 'upcoming' && <span className="vc-row-actions">
        {discardable && file.state !== 'localDeleted' && <StageButton label={t('vc.discard.item', { item: item.label })} disabled={vc.busy !== null} onClick={() => discardItem(detail, item)}><DiscardIcon size={13} /></StageButton>}
        {kind === 'staged' && <StageButton label={t('vc.stage.unstageItem', { item: item.label })} onClick={() => vc.unstageItem(detail, item.id, allDetails)}>−</StageButton>}
        {kind === 'changes' && <StageButton label={t('vc.stage.stageItem', { item: item.label })} onClick={() => void onStageItem(detail, item.id)}>+</StageButton>}
      </span>}
    </li>)}{items.length > visibleCount && <li><button type="button" className="vc-section-action" onClick={() => setPage({ key: pageKey, count: visibleCount + DETAIL_PAGE_SIZE })}>{t('vc.changes.loadMore')}</button></li>}</ul>}
  </li>
}

function StageButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  const { triggerProps, tooltip } = useTooltip(label)
  return <><button type="button" className="vc-stage-button" aria-label={label} {...triggerProps} disabled={disabled} onClick={onClick}>{children}</button>{tooltip}</>
}

function entityIcon(kind: string) {
  if (kind === 'flow') return <FlowIcon size={13} />
  if (kind === 'request') return <SendIcon size={13} />
  if (kind === 'environment') return <VariablesIcon size={13} />
  if (kind === 'monitor' && FEATURE_FLAGS.valueMonitors) return <MonitorIcon size={13} />
  if (kind === 'mockServer') return <MockServerIcon size={13} />
  return <FolderIcon size={13} />
}

function toggleSet(current: Set<string>, value: string) {
  const next = new Set(current)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}
