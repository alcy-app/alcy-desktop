import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { useTheme } from '../../shared/appearance/use-theme'
import { useLanguage } from '../../shared/i18n/use-language'
import { ShortcutKeys } from '../../shared/shortcuts/ShortcutKeys'
import { useShortcuts } from '../../shared/shortcuts/use-shortcuts'
import { Button } from '../../shared/ui/Button'
import { IconButton } from '../../shared/ui/IconButton'
import { ChevronLeftIcon, ChevronRightIcon, MaximizeIcon, PlayIcon, StopIcon } from '../../shared/ui/icons'
import { Modal } from '../../shared/ui/Modal'
import { highlightMedia, type ReleaseHighlight, type ReleaseHighlightTarget } from './release-highlights'

interface ReleaseHighlightsProps {
  highlights: ReleaseHighlight[]
  activeId: string
  onSelect: (id: string) => void
  onTry?: (target: ReleaseHighlightTarget) => void
  /** The active tab, to bring the person back here from the list of changes. */
  activeTabRef: Ref<HTMLButtonElement>
}

/** Size of the captures: keeps the layout still while an image loads. */
const IMAGE_SIZE = { width: 1568, height: 980 }

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** The main features of a version, one at a time: pick one to see it at work. */
export function ReleaseHighlights({ highlights, activeId, onSelect, onTry, activeTabRef }: ReleaseHighlightsProps) {
  const { language, t } = useLanguage()
  const { bindings } = useShortcuts()
  const id = useId()
  const listRef = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(() => !prefersReducedMotion())
  const [enlarged, setEnlarged] = useState(false)
  const activeIndex = Math.max(0, highlights.findIndex((highlight) => highlight.id === activeId))
  const active = highlights[activeIndex]
  const { target } = active
  const combo = target?.kind === 'action' ? bindings[target.action][0] : undefined

  const wrappedIndex = (index: number) => (index + highlights.length) % highlights.length

  const handleKeyDown = (event: KeyboardEvent) => {
    let next: number
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowRight':
        next = wrappedIndex(activeIndex + 1)
        break
      case 'ArrowUp':
      case 'ArrowLeft':
        next = wrappedIndex(activeIndex - 1)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = highlights.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    onSelect(highlights[next].id)
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus()
  }

  return (
    <section className="release-highlights" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} className="release-heading">{t('releaseNotes.highlights')}</h2>
      <div className="release-showcase">
        <div ref={listRef} className="release-showcase-list" role="tablist" aria-orientation="vertical" aria-labelledby={`${id}-heading`} onKeyDown={handleKeyDown}>
          {highlights.map((highlight, index) => (
            <button
              key={highlight.id}
              ref={index === activeIndex ? activeTabRef : undefined}
              type="button"
              role="tab"
              id={`${id}-tab-${highlight.id}`}
              aria-selected={index === activeIndex}
              aria-controls={`${id}-panel`}
              tabIndex={index === activeIndex ? 0 : -1}
              className="release-showcase-tab"
              onClick={() => onSelect(highlight.id)}
            >
              {highlight.title[language]}
            </button>
          ))}
        </div>

        <div id={`${id}-panel`} className="release-showcase-panel" role="tabpanel" aria-labelledby={`${id}-tab-${active.id}`}>
          <div className="release-stage">
            <button
              type="button"
              className="release-stage-open"
              aria-label={t('releaseNotes.enlarge', { title: active.title[language] })}
              onClick={() => setEnlarged(true)}
            >
              <HighlightImage key={active.id} highlight={active} playing={playing && !enlarged} />
              <span className="release-stage-hint" aria-hidden="true">
                <MaximizeIcon size={12} />
              </span>
            </button>
          </div>
          <div className="release-caption">
            <p className="release-caption-text">{active.text[language]}</p>
            <div className="release-caption-actions">
              {active.animated && <PlayToggle playing={playing} onChange={setPlaying} />}
              {combo && <ShortcutKeys combo={combo} />}
              {target && onTry && <Button size="md" onClick={() => onTry(target)}>{t('releaseNotes.tryIt')}</Button>}
            </div>
          </div>
        </div>
      </div>
      {enlarged && (
        <Lightbox
          highlight={active}
          playing={playing}
          onPlayingChange={setPlaying}
          onStep={highlights.length > 1 ? (step) => onSelect(highlights[wrappedIndex(activeIndex + step)].id) : undefined}
          onClose={() => setEnlarged(false)}
        />
      )}
    </section>
  )
}

function HighlightImage({ highlight, playing }: { highlight: ReleaseHighlight; playing: boolean }) {
  const { language } = useLanguage()
  const { theme } = useTheme()
  const { still, animation } = highlightMedia(highlight, language, theme)
  // Decorative: the tab name and the caption already say what it shows.
  return <img className="release-image" src={playing && animation ? animation : still} {...IMAGE_SIZE} alt="" decoding="async" draggable={false} />
}

function PlayToggle({ playing, onChange }: { playing: boolean; onChange: (playing: boolean) => void }) {
  const { t } = useLanguage()
  return (
    <IconButton
      size="md"
      icon={playing ? <StopIcon size={12} /> : <PlayIcon size={12} />}
      label={playing ? t('releaseNotes.stop') : t('releaseNotes.play')}
      onClick={() => onChange(!playing)}
    />
  )
}

interface LightboxProps {
  highlight: ReleaseHighlight
  playing: boolean
  onPlayingChange: (playing: boolean) => void
  onStep?: (step: 1 | -1) => void
  onClose: () => void
}

function Lightbox({ highlight, playing, onPlayingChange, onStep, onClose }: LightboxProps) {
  const { language, t } = useLanguage()
  const onStepRef = useRef(onStep)
  useEffect(() => {
    onStepRef.current = onStep
  })

  // On the document, because the dialog itself has the focus when it opens.
  useEffect(() => {
    const handleArrows = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      event.preventDefault()
      onStepRef.current?.(event.key === 'ArrowRight' ? 1 : -1)
    }
    document.addEventListener('keydown', handleArrows)
    return () => document.removeEventListener('keydown', handleArrows)
  }, [])

  return (
    <Modal title={highlight.title[language]} closeAriaLabel={t('common.close')} onClose={onClose} className="release-lightbox">
      <div className="release-stage">
        <HighlightImage key={highlight.id} highlight={highlight} playing={playing} />
      </div>
      <div className="release-caption">
        <p className="release-caption-text">{highlight.text[language]}</p>
        <div className="release-caption-actions">
          {highlight.animated && <PlayToggle playing={playing} onChange={onPlayingChange} />}
          {onStep && (
            <>
              <IconButton size="md" icon={<ChevronLeftIcon />} label={t('releaseNotes.previous')} onClick={() => onStep(-1)} />
              <IconButton size="md" icon={<ChevronRightIcon />} label={t('releaseNotes.next')} onClick={() => onStep(1)} />
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
