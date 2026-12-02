import { translate } from '../../../../game-core/localization/translations';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { TranslationKey } from '../../../../game-core/localization/locale-types';
import type { MiniGameSnapshot } from '../../../../game-core/minigames/minigame-types';
import type { TourPhase } from '../../../../game-core/tours/tour-types';
import { useGame } from '../../../context/GameContext';
import { QuestionScreenShell } from '../shared/question-shell';
import { getPosterBlurPx, getPosterRevealProgress } from './poster-reveal-curve';
import { PosterPuzzleOverlay } from './PosterPuzzleOverlay';
import type { PosterRevealMode } from '../../../../game-core/minigames/visual-guess/poster-mystery';
import { visibleQuoteWordCount } from './quote-display-policy';
import movieMediaFallbacks from '../../../../game-core/minigames/visual-guess/media-fallbacks.generated.json';

/** Bundled directly into the renderer, so a stale/copy-incomplete public folder
 * does not turn a valid question into the 'image unavailable' screen.
 * Entries are generated from the user's real local movie images, never invented.
 */
function fallbackMovieImage(url: string): string | null {
  const pathPart = url.split('?')[0]?.split('#')[0] ?? '';
  const key = pathPart.includes('/visual-guess/') ? pathPart.split('/visual-guess/').pop() : null;
  if (!key || !/^(Posters|Frame)\/[\w.-]+\.(jpg|jpeg|png|webp|avif)$/i.test(key)) return null;
  return (movieMediaFallbacks.assets as Record<string, { dataUrl: string }>)[key]?.dataUrl ?? null;
}

const MOVIE_CLUE_LABELS: Record<'frame' | 'quote', TranslationKey> = {
  frame: 'gameplay.visual.clue.frame',
  quote: 'gameplay.visual.clue.quote',
};
const MODE_LABELS: Record<'poster' | 'scene' | 'eyes' | 'childhood' | 'silhouette' | 'zoom' | 'reveal', TranslationKey> = {
  poster: 'gameplay.visual.mode.poster',
  scene: 'gameplay.visual.mode.scene',
  eyes: 'gameplay.visual.mode.eyes',
  childhood: 'gameplay.visual.mode.childhood',
  silhouette: 'gameplay.visual.mode.silhouette',
  zoom: 'gameplay.visual.mode.zoom',
  reveal: 'gameplay.visual.mode.reveal',
};
const POSTER_VARIANT_LABELS: Record<PosterRevealMode, TranslationKey> = {
  blur: 'gameplay.visual.variant.posterPuzzle',
  zoom: 'gameplay.visual.variant.posterPuzzle',
  spotlight: 'gameplay.visual.variant.posterPuzzle',
  puzzle: 'gameplay.visual.variant.posterPuzzle',
  color: 'gameplay.visual.variant.posterPuzzle',
};
/** Two public minigames, one shared UI. Never put the answer in alt text or UI captions. */
export function VisualGuessScreen({ miniGame, tourPhase }: { miniGame: MiniGameSnapshot; tourPhase: TourPhase }) {
  const { snapshot } = useGame();
  const data = miniGame.visualGuess;
  const [imageError, setImageError] = useState(false);
  const [useRemoteMedia, setUseRemoteMedia] = useState(false);
  const [useBundledFallback, setUseBundledFallback] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  const showingResult = tourPhase === 'scoring';

  useEffect(() => { setImageError(false); setUseRemoteMedia(false); setUseBundledFallback(false); }, [data?.imageUrl, data?.eyesImageUrl, data?.childhoodImageUrl, showingResult]);
  useEffect(() => {
    if (!data || !['reveal', 'poster'].includes(data.mode) || tourPhase !== 'answer_window_open') return undefined;
    const id = window.setInterval(() => setClock(Date.now()), 100);
    return () => window.clearInterval(id);
  }, [data?.imageUrl, data?.mode, tourPhase]);

  const revealDuration = Math.max(1, snapshot.tour.phaseDurationMs);
  // phaseEndsAt (rather than phaseStartedAt) honors pause/resume without the
  // puzzle tiles progressing while the host pauses the round.
  const remainingMs = snapshot.tour.isPaused
    ? snapshot.tour.phaseRemainingMs
    : snapshot.tour.phaseEndsAt !== null
      ? Math.max(0, snapshot.tour.phaseEndsAt - clock)
      : revealDuration;
  const revealProgress = showingResult ? 1
    : tourPhase === 'answer_window_open'
      ? Math.min(1, Math.max(0, 1 - remainingMs / revealDuration))
      : 0;
  const revealedTiles = Math.floor(revealProgress * 24);
  const posterProgress = showingResult ? 1
    : tourPhase === 'answer_window_open'
      ? getPosterRevealProgress(revealDuration, remainingMs, miniGame.questionDifficulty)
      : 0;
  const tileOrder = useMemo(() => {
    // Deterministic across renders, no flicker whenever the scoreboard snapshot updates.
    const keyed = Array.from({ length: 24 }, (_, index) => index);
    return keyed.map((index) => ({ index, order: (index * 13 + 7) % 24 }));
  }, []);

  if (!data) return null;
  const isAr = snapshot.locale === 'ar';
  const movieKind = miniGame.id === 'guess-movie' ? data.movieClueKind ?? 'poster' : null;
  const isPortrait = miniGame.id === 'guess-star';
  const isChildhood = isPortrait && data.mode === 'childhood';
  const embeddedImage = miniGame.id === 'guess-movie' && data.imageUrl
    ? fallbackMovieImage(data.imageUrl) : null;
  const displayedImageUrl = isPortrait
    ? (isChildhood ? (showingResult ? data.imageUrl : (data.childhoodImageUrl ?? ''))
      : (showingResult ? data.imageUrl : (data.eyesImageUrl ?? '')))
    : useBundledFallback && embeddedImage ? embeddedImage
    : useRemoteMedia ? data.fallbackImageUrl : data.imageUrl;
  const modeKey: TranslationKey = movieKind === 'quote' && data.movieQuoteMode === 'complete'
    ? 'gameplay.visual.quote.complete'
    : movieKind === 'quote' && data.movieQuoteMode === 'speaker'
      ? 'gameplay.visual.quote.speaker'
      : movieKind === 'frame' || movieKind === 'quote'
        ? MOVIE_CLUE_LABELS[movieKind]
        : miniGame.id === 'guess-movie'
          ? POSTER_VARIANT_LABELS[data.posterReveal?.mode ?? 'puzzle']
          : MODE_LABELS[data.mode];
  const modeText = translate(snapshot.locale, modeKey);
  const focus = data.focus;
  const isPoster = data.mode === 'poster' && movieKind === 'poster';
  const isFrame = movieKind === 'frame';
  const isMovieQuote = movieKind === 'quote';
  const isQuoteText = isMovieQuote && Boolean(data.movieQuoteText) && !data.imageUrl;
  const isZoom = data.mode === 'zoom';
  const posterPlan = isPoster ? data.posterReveal : null;
  const quoteWords = isQuoteText ? (data.movieQuoteText ?? '').trim().split(/\s+/) : [];
  const startingShare = miniGame.questionDifficulty === 'easy' ? .35 : miniGame.questionDifficulty === 'hard' ? .13 : .24;
  // A quote used to identify a speaker or complete an ending is fully readable
  // immediately; only "Which film?" keeps the gradual word reveal.
  const quoteVisibleWords = visibleQuoteWordCount(
    data.movieQuoteMode ?? null, quoteWords.length, startingShare, posterProgress, showingResult, remainingMs, tourPhase,
  );
  const visibleQuote = quoteWords.slice(0, quoteVisibleWords).join(' ');
  // Quotes may reveal gradually only in movie-identification mode; frames stay crisp.
  const quoteImageBlur = showingResult || (tourPhase === 'answer_window_open' && remainingMs <= 1000)
    ? 0 : getPosterBlurPx(revealDuration, remainingMs, miniGame.questionDifficulty);
  // V73: the poster is static. Only safe puzzle squares disappear over time;
  // printed title tiles remain covered even after the scoring reveal.
  const puzzleProgress = showingResult ? 1 : posterProgress;
  const imageClass = `v36-visual-image v36-visual-image-${data.mode}`;
  const imageStyle: CSSProperties = isZoom
    ? { objectPosition: `${focus.x}% ${focus.y}%`, transform: 'scale(2.15)', transformOrigin: `${focus.x}% ${focus.y}%` }
    : { objectPosition: `${focus.x}% ${focus.y}%` };

  // Long Egyptian movie titles and dialogue endings need larger cards and
  // smaller type, without truncating their answer text.
  const longestChoice = Math.max(0, ...data.choices.map(choice => Array.from(choice.label).length));
  const answerSizeClass = longestChoice > 45 ? 'v61-visual-answers-xl'
    : longestChoice > 25 ? 'v61-visual-answers-long' : 'v61-visual-answers-normal';

  return <QuestionScreenShell
    miniGame={miniGame}
    tourPhase={tourPhase}
    helperText=""
    choices={data.choices.map(c => ({ command: c.command, label: c.label, tone: 'cyan' as const }))}
    layout="choice"
    shellClassName={`v36-visual-shell ${answerSizeClass} ${data.movieQuoteMode === 'complete' ? 'v54-quote-complete-shell' : ''}`}
    bodyClassName="v36-visual-body"
  >
    <div className={`v36-visual-stage v36-visual-stage-${data.mode} ${showingResult ? 'v36-visual-revealed' : ''}`}>
      <div className={`v36-visual-frame ${isPoster ? 'v36-visual-frame-poster' : ''} ${isPortrait ? isChildhood ? 'v205-star-childhood-frame' : showingResult ? 'v66-star-full-frame' : 'v66-star-eyes-frame' : ''} ${isFrame || isMovieQuote ? 'v53-movie-wide-frame' : ''} ${isQuoteText ? 'v53-movie-text-frame' : ''}`}
        style={isPoster && (data.posterAspectRatio ?? 0) > 1 ? { width: 'min(100%, 850px)' } : undefined}>
        <div className={`v36-visual-canvas ${isPortrait ? isChildhood ? 'v205-star-childhood-canvas' : showingResult ? 'v66-star-full-canvas' : 'v66-star-eyes-canvas' : ''} ${isPoster ? 'v49-poster-canvas' : ''} ${isQuoteText ? 'v53-movie-quote-canvas' : ''}`}
          style={isPoster ? { '--poster-aspect': String(data.posterAspectRatio ?? 2 / 3) } as CSSProperties : undefined}>
          {isQuoteText ? <div className="v53-movie-quote" lang={isAr ? 'ar' : 'en'} dir={isAr ? 'rtl' : 'ltr'}>
            <span className="v53-movie-quote-glyph" aria-hidden="true">❝</span>
            <p>{visibleQuote}{quoteVisibleWords < quoteWords.length ? <span className="v53-movie-quote-cursor" aria-hidden="true">…</span> : null}
              {data.movieQuoteMode === 'complete' ? <span className="v54-quote-missing" aria-label={translate((isAr ? 'ar' : 'en'), 'ui.visualGuessScreen.missingEnding')}>
                {showingResult && data.movieQuoteCompletionAnswer ? ` ${data.movieQuoteCompletionAnswer}` : ' ____'}
              </span> : null}
            </p>
          </div> : !imageError ? <img
            src={displayedImageUrl}
            className={imageClass}
            alt={translate((isAr ? 'ar' : 'en'), 'ui.visualGuessScreen.mysteryPictureClue')}
            draggable={false}
            loading="eager"
            style={isPortrait ? { filter: 'none', transform: 'none', objectFit: 'contain', objectPosition: 'center' }
              : isPoster ? { objectPosition: 'center', filter: 'none', transform: 'none' } : isFrame ? { filter: 'none' }
              : isMovieQuote ? { filter: quoteImageBlur > 0 ? `blur(${quoteImageBlur.toFixed(2)}px)` : 'none' } : showingResult && isZoom
              ? { objectPosition: `${focus.x}% ${focus.y}%` } : imageStyle}
            onError={() => {
              // A missing dist/ asset or old build must never spoil a movie round:
              // first recover the exact same poster/frame from the renderer bundle.
              console.warn('[VisualGuess] Image failed:', { gameId: miniGame.id, clueKind: movieKind,
                url: useBundledFallback ? '[embedded offline fallback]' : displayedImageUrl });
              if (isPortrait) { setImageError(true); return; }
              if (!useBundledFallback && embeddedImage) setUseBundledFallback(true);
              else if (!useRemoteMedia && !useBundledFallback && data.fallbackImageUrl && data.fallbackImageUrl !== data.imageUrl) setUseRemoteMedia(true);
              else setImageError(true);
            }}
          /> : <div role="status" className="v36-visual-media-error">
            <b aria-hidden="true">⚠</b>
            <span>{translate(snapshot.locale, miniGame.id === 'guess-star' ? 'gameplay.visual.media.starMissing' : 'gameplay.visual.media.movieMissing')}</span>
          </div>}
          {isPoster && !imageError ? <PosterPuzzleOverlay
            plan={posterPlan}
            titleMasks={data.titleMasks ?? (data.titleMask ? [data.titleMask] : [])}
            progress={puzzleProgress}
            difficulty={miniGame.questionDifficulty ?? 'medium'}
          /> : null}
          {data.mode === 'reveal' && !isFrame && !showingResult && !imageError ? (
            <div className="v36-visual-reveal-grid" aria-hidden="true">
              {tileOrder.map(({ index, order }) => <span
                key={index}
                className={order < revealedTiles ? 'v36-visual-tile-gone' : ''}
              />)}
            </div>
          ) : null}
        </div>
      </div>
      <span className="v36-visual-mode-badge">{modeText}</span>
    </div>
  </QuestionScreenShell>;
}

