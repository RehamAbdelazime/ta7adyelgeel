import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MiniGameSnapshot, ShapeCountShapeId } from '../../../../game-core/minigames/minigame-types';
import type { TourPhase } from '../../../../game-core/tours/tour-types';
import { MINI_GAME_BY_ID } from '../../../../game-core/minigames/minigame-registry';
import { useGame } from '../../../context/GameContext';
import { useTranslation } from '../../../i18n/useTranslation';
import { SHAPE_COLORS, type ChoiceTone, getCorrectAnswerText } from './overlay-types';
import { getCorrectOptionNumber, getCommandOptionNumber, getAnswerCountsByOption } from './answer-helpers';
import { useRoundRevealContinue } from './RoundRevealContext';

/**
 * Visual variants share timer, answer logic, choices, and Twitch hint/footer.
 * 'legacy' is retained for compatibility; all registered games opt into a shared layout.
 */
export type QuestionLayout = 'legacy' | 'choice' | 'focus' | 'interactive';

export type QuestionChoiceItem = {
  command: string;
  label: string;
  tone: ChoiceTone;
  shape?: ShapeCountShapeId;
  /** Show the numeric Twitch command once, without a redundant text label. */
  numberOnly?: boolean;
  resultState?: 'pending' | 'correct' | 'disabled';
};

// ─── QuestionScreenShell ──────────────────────────────────────────────────────
// Layout uses new `qshell-*` class names to avoid conflicts with the
// thousands of !important rules targeting .gameplay-question-body /
// .gameplay-question-choices in the legacy CSS.
// Visual styling (colours, borders, shadows) still comes from CSS classes;
// structural layout (flex/grid, height distribution) is controlled here.

type QuestionPhaseTimerProps = {
  isRunning: boolean;
  phaseStartedAt: number | null;
  phaseDurationMs: number;
  phaseRemainingMs: number;
  readyLabel: string;
  remainingLabel: (seconds: number) => string;
  modern?: boolean;
};

/**
 * Keeps the 10fps countdown repaint isolated from the question body.
 * The previous implementation updated QuestionScreenShell itself on every
 * animation frame (up to 60 renders/second), which also rerendered animated
 * game content such as the maze, icons, and media cards.
 */
function QuestionPhaseTimer({
  isRunning,
  phaseStartedAt,
  phaseDurationMs,
  phaseRemainingMs,
  readyLabel,
  remainingLabel,
  modern = false,
}: QuestionPhaseTimerProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning || phaseStartedAt === null || phaseDurationMs <= 0) {
      setNow(Date.now());
      return undefined;
    }

    const update = () => setNow(Date.now());
    update();
    const intervalId = window.setInterval(update, 100);
    return () => window.clearInterval(intervalId);
  }, [isRunning, phaseStartedAt, phaseDurationMs]);

  const elapsedMs = isRunning && phaseStartedAt !== null
    ? Math.max(0, now - phaseStartedAt)
    : Math.max(0, phaseDurationMs - phaseRemainingMs);
  const remainingMs = phaseDurationMs > 0
    ? Math.max(0, phaseDurationMs - elapsedMs)
    : Math.max(0, phaseRemainingMs);
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const progress = isRunning && phaseDurationMs > 0
    ? Math.max(0, Math.min(1, remainingMs / phaseDurationMs))
    : 1;

  return (
    <div
      className={`gameplay-question-timer ${modern && isRunning && remainingSeconds <= 5 ? 'qshell-timer-urgent' : ''}`}
      role="timer"
      aria-label={isRunning ? remainingLabel(remainingSeconds) : readyLabel}
      aria-live="off"
      style={modern ? undefined : { flex: '1 1 auto', minWidth: 0, maxWidth: 'clamp(200px, 28vw, 420px)', display: 'flex', alignItems: 'center', gap: 'clamp(8px,.7vw,12px)', background: 'transparent', border: 0, padding: 0, boxShadow: 'none' }}
    >
      <i className="gameplay-question-timer-icon" aria-hidden="true" />
      <div className="gameplay-question-timer-track" style={modern ? undefined : { flex: '1 1 auto', minWidth: 0 }}>
        <span
          className="gameplay-question-timer-fill"
          style={{ '--timer-progress': `${progress * 100}%`, '--timer-scale': String(progress) } as CSSProperties}
        />
      </div>
      <strong style={modern ? undefined : { minWidth: '3.5ch', color: '#9ff8ff', fontSize: 'clamp(15px,1.1vw,22px)', lineHeight: 1, whiteSpace: 'nowrap' }}>
        {isRunning ? `${remainingSeconds}s` : readyLabel}
      </strong>
    </div>
  );
}

export function QuestionScreenShell({
  miniGame,
  tourPhase,
  helperText,
  choices = [],
  bodyClassName = '',
  shellClassName = '',
  layout = 'legacy',
  eyebrow,
  showHeaderHelperText = false,
  isAnswerReveal: isAnswerRevealOverride,
  correctAnswerText,
  children,
}: {
  miniGame: MiniGameSnapshot;
  tourPhase: TourPhase;
  helperText: string;
  choices?: QuestionChoiceItem[];
  bodyClassName?: string;
  shellClassName?: string;
  /** Opt-in to the new shared game-show layouts. Default keeps older games untouched. */
  layout?: QuestionLayout;
  eyebrow?: ReactNode;
  /** Render helper instructions directly below the question heading. */
  showHeaderHelperText?: boolean;
  /** Override for games whose answer is not represented by an option number. */
  isAnswerReveal?: boolean;
  /** Optional localized/custom answer text for the reveal banner. */
  correctAnswerText?: ReactNode;
  children: ReactNode;
}) {
  const { actions, snapshot } = useGame();
  const t = useTranslation();
  const continueToLeaderboard = useRoundRevealContinue();

  const isTourMode = snapshot.activeSessionMode === 'tour';
  const roundLabel = isTourMode && snapshot.tour.totalRounds > 0
    ? `${t('gameplay.round.label')} ${snapshot.tour.roundNumber}/${snapshot.tour.totalRounds}`
    : '';
  const questionLabel = snapshot.tour.roundNumber > 0
    ? `${t('gameplay.question.label')} ${snapshot.tour.roundNumber}`
    : t('gameplay.question.label');

  const correctOptionNumber = getCorrectOptionNumber(miniGame);
  const isAnswerReveal = isAnswerRevealOverride
    ?? (tourPhase === 'scoring');
  const revealText = correctAnswerText ?? getCorrectAnswerText(miniGame, t);
  // Preserve the service's command-to-answer mapping while displaying !1,!2,!3,!4
  // in visual order. A randomized choice set belongs in the game service, not UI.
  const orderedChoices = [...choices].sort((a, b) =>
    (getCommandOptionNumber(a.command) ?? Number.MAX_SAFE_INTEGER)
    - (getCommandOptionNumber(b.command) ?? Number.MAX_SAFE_INTEGER),
  );
  const choiceCount = Math.min(orderedChoices.length, 4);
  const hasChoices = choiceCount > 0;
  const answerCounts = getAnswerCountsByOption(miniGame);
  // Choice cards already highlight the correct answer. A second announcement
  // covers the artwork and forces the viewer to read the same result twice.
  const showRevealBanner = isAnswerReveal && !hasChoices
    && miniGame.id !== 'count-the-beat' && miniGame.id !== 'maze-gates' && miniGame.id !== 'laser-challenge'
;
  const stageElement = typeof document !== 'undefined'
    ? document.querySelector('.game-scene-stage') : null;
  const isModern = layout !== 'legacy';
  const displayGameName = isModern
    ? t(MINI_GAME_BY_ID[miniGame.id].titleKey)
    : miniGame.title;

  const revealAction = isAnswerReveal ? (
    <button
      className="qshell-reveal-primary-action qshell-reveal-stage-action"
      type="button"
      onClick={continueToLeaderboard ?? actions.skipPhase}
      data-testid="reveal-to-scoreboard"
    >
      <span>{t('gameplay.score.showRanking')}</span>
      <b aria-hidden="true">➜</b>
    </button>
  ) : null;

  // ── SHELL: flex column, fills its container ─────────────────────────────────
  const shellStyle: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    position: 'relative',
    gap: 0,
    padding: 0,
  };

  // ── HEADER: shrinks to its natural height ───────────────────────────────────
  const headerStyle: CSSProperties = {
    flexShrink: 0,
    flexGrow: 0,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 'clamp(4px, 0.5vh, 8px)',
    padding: 'clamp(10px, 1vh, 16px) clamp(18px, 1.5vw, 32px) 0',
    zIndex: 2,
  };

  // ── CONTENT: fills remaining height, side-by-side layout ───────────────────
  const contentStyle: CSSProperties = {
    flex: '1 1 auto',
    minHeight: 0,
    display: 'grid',
    gridTemplateColumns: hasChoices ? '1fr 320px' : '1fr',
    gridTemplateRows: '1fr',
    gap: 'clamp(14px, 1.2vw, 26px)',
    padding: 'clamp(8px, 0.8vh, 14px) clamp(16px, 1.5vw, 28px) clamp(10px, 1vh, 16px)',
    alignItems: 'stretch',
    zIndex: 1,
  };

  // ── BODY (left column): grid so single child fills it exactly ───────────────
  const bodyStyle: CSSProperties = {
    minHeight: 0,
    minWidth: 0,
    display: 'grid',
    gridTemplateRows: '1fr',
    gridTemplateColumns: '1fr',
    overflow: 'hidden',
    position: 'static', // prevent legacy CSS absolute-positioning from winning
  };

  // ── CHOICES (right column): each card fills equal row ──────────────────────
  const choicesStyle: CSSProperties = {
    minHeight: 0,
    display: 'grid',
    gridTemplateRows: `repeat(${choiceCount}, 1fr)`,
    gap: 'clamp(12px, 1.2vh, 20px)',
  };

  return (
    <div
      className={`gameplay-question-shell gameplay-question-${miniGame.id} gameplay-session-${snapshot.activeSessionMode} ${isModern ? `qshell-v17 qshell-v18 qshell-v19 qshell-v20 qshell-layout-${layout}` : ''} ${shellClassName} ${isAnswerReveal ? 'gameplay-question-shell-reveal' : ''}`.trim()}
      style={shellStyle}
    >
      {/* The action belongs in the free stage apron BELOW the screen.
          A portal avoids the question shell's overflow:hidden without shifting
          the answer cards or covering the question/image/timer. */}
      {revealAction && (stageElement ? createPortal(revealAction, stageElement) : revealAction)}

      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="qshell-header" style={isModern ? undefined : headerStyle}>
        {/* Meta badge + timer on the same line */}
        <div className="qshell-topline" style={isModern ? undefined : { display: 'flex', alignItems: 'center', gap: 'clamp(10px, 1vw, 20px)', width: '100%', justifyContent: 'center' }}>

          {isModern ? <strong className="qshell-game-name">{displayGameName}</strong> : null}
          <div className="gameplay-question-meta" aria-label={`${questionLabel} ${roundLabel}`}
               style={isModern ? undefined : { flexShrink: 0 }}>
            <span>{questionLabel}</span>
            {roundLabel ? <b>{roundLabel}</b> : null}
          </div>

        </div>

        {/* A single full-width read on time, directly under the compact game banner.
            The host control is stage-anchored above the host, not inside this HUD. */}
        <QuestionPhaseTimer
          isRunning={tourPhase === 'answer_window_open' || (tourPhase === 'tour_starting' && miniGame.id === 'memory-count')}
          phaseStartedAt={snapshot.tour.phaseStartedAt}
          phaseDurationMs={snapshot.tour.phaseDurationMs}
          phaseRemainingMs={snapshot.tour.phaseRemainingMs}
          readyLabel={tourPhase === 'tour_starting' && miniGame.id === 'count-the-beat'
            ? t('ui.countTheBeatScreen.watchAndCount')
            : t('gameplay.timer.ready')}
          remainingLabel={(seconds) => t('gameplay.timer.remaining', { seconds: String(seconds) })}
          modern={isModern}
        />

        {eyebrow ? <div className="gameplay-question-eyebrow">{eyebrow}</div> : null}

        {/* Question text — full width below */}
        {miniGame.statement.trim() ? (
          <h2 className="qshell-title" style={isModern ? undefined : { margin: 0, textAlign: 'center', color: '#ffffff', fontSize: 'clamp(20px,1.6vw,34px)', lineHeight: 1.18, fontFamily: 'var(--display-font)', textShadow: '0 4px 0 rgba(0,0,0,.52), 0 0 18px rgba(255,255,255,.28)', textTransform: 'uppercase', letterSpacing: '.04em', width: '100%' }}>
            {miniGame.statement}
          </h2>
        ) : null}

        {showHeaderHelperText && helperText ? (
          <p className="gameplay-question-header-helper">{helperText}</p>
        ) : null}
      </div>

      {/* Answer announcement overlays the board; it never alters the header
          height or pushes the answer cards down while the reveal is visible. */}
      {showRevealBanner ? (
        <div className="gameplay-answer-reveal-banner qshell-reveal-v32" role="status">
          <span className="qshell-reveal-check" aria-hidden="true">✓</span>
          <span>{t('gameplay.answer.correct')}</span>
          {correctOptionNumber !== null ? <b className="qshell-reveal-command" dir="ltr">!{correctOptionNumber}</b> : null}
          <strong>{revealText}</strong>
        </div>
      ) : null}

      {/* ── Content: body left | choices right ────────────────────────── */}
      <div className="qshell-content" style={isModern ? undefined : contentStyle}>
        {/* Body — left column, fills first grid cell */}
        <div
          className={`qshell-body ${bodyClassName}`}
          style={isModern ? undefined : bodyStyle}
        >
          {children}
        </div>

        {/* Choices — right column */}
        {hasChoices ? (
          <div
            className={`gameplay-question-choices gameplay-question-choices-${choiceCount} qshell-choices`}
            dir={snapshot.direction}
            style={isModern ? undefined : choicesStyle}
          >
            {orderedChoices.map((choice) => {
              const optionNumber = getCommandOptionNumber(choice.command);
              const defaultResultState = isAnswerReveal && correctOptionNumber !== null
                ? optionNumber === correctOptionNumber ? 'correct' : 'disabled'
                : 'pending';
              const resultState = choice.resultState ?? defaultResultState;
              return (
                <ChoiceCard
                  key={`${choice.command}-${choice.label}-${choice.shape ?? 'text'}`}
                  command={choice.command}
                  label={choice.label}
                  tone={resultState === 'correct' ? 'green' : choice.tone}
                  shape={choice.shape}
                  numberOnly={choice.numberOnly}
                  isOpen={miniGame.acceptsAnswers && !isAnswerReveal}
                  resultState={resultState}
                  answerCount={isModern ? (answerCounts.get(optionNumber ?? 0) ?? 0) : undefined}
                  answerCountAriaLabel={t('gameplay.answers.countUnit')}
                />
              );
            })}
          </div>
        ) : null}
      </div>

      {/* Legacy-only hint footer. The modern answer cards already show per-option
          vote totals, so do not render a redundant “0 answers” total below them. */}
      {!isModern ? (
        <div className="gameplay-question-side-hints qshell-footer" style={{ flexShrink: 0 }} aria-live="polite">
          <aside className="gameplay-question-side-hint gameplay-question-side-hint-left">
            <small>{t('gameplay.chat.command')}</small>
            <span>{helperText}</span>
          </aside>
          <aside className="gameplay-question-side-hint gameplay-question-side-hint-right">
            <small>{t('gameplay.liveAnswers')}</small>
            <b>{miniGame.officialAnswerCount}</b>
          </aside>
        </div>
      ) : null}
    </div>
  );
}

// ─── MediaCard ────────────────────────────────────────────────────────────────
// Fully inline-styled so no CSS cascade can break the layout.
// Image fills row 1, caption is row 2 (optional).

export function MediaCard({
  imageUrl,
  altText = '',
  fallbackIcon = '🖼️',
  objectFit = 'cover',
  caption,
}: {
  imageUrl?: string | null;
  altText?: string;
  fallbackIcon?: string;
  objectFit?: 'cover' | 'contain';
  caption?: ReactNode;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => { setImageFailed(false); }, [imageUrl]);
  const showImage = Boolean(imageUrl) && !imageFailed;

  return (
    <div style={{
      width: '100%',
      height: '100%',
      display: 'grid',
      gridTemplateRows: caption ? '1fr auto' : '1fr',
      gridTemplateColumns: '1fr',
      gap: caption ? 'clamp(10px,1vh,16px)' : 0,
    }}>
      {/* Image card */}
      <div className="qshell-media-frame" style={{
        minHeight: 0,
        width: '100%',
        height: '100%',
        alignSelf: 'stretch',
        justifySelf: 'stretch',
        borderRadius: 'clamp(14px,1.1vw,22px)',
        overflow: 'hidden',
        background: 'rgba(0,5,18,0.85)',
        border: '1px solid rgba(34,231,255,0.30)',
        boxShadow: '0 0 32px rgba(0,0,0,0.60),0 0 18px rgba(34,231,255,0.08),inset 0 0 22px rgba(0,0,0,0.42)',
        '--qshell-media-bg': showImage ? `url("${imageUrl}")` : 'none',
      } as CSSProperties}>
        {showImage ? (
          <img
            src={imageUrl!}
            alt={altText}
            loading="eager"
            draggable={false}
            onError={() => setImageFailed(true)}
            className="qshell-media-img"
            style={{ width: '100%', height: '100%', display: 'block', objectFit, objectPosition: 'center' }}
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', background: 'radial-gradient(circle at 50% 38%,rgba(45,244,255,.06),transparent 56%)' }}>
            <span style={{ fontSize: 'clamp(52px,4.8vw,90px)', lineHeight: 1, filter: 'drop-shadow(0 0 18px rgba(45,244,255,.22))' }}>
              {fallbackIcon}
            </span>
          </div>
        )}
      </div>

      {/* Caption row */}
      {caption ? (
        <div className="qshell-media-caption" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'visible' }}>
          {caption}
        </div>
      ) : null}
    </div>
  );
}

// ─── ChoiceCard ───────────────────────────────────────────────────────────────

export function ChoiceCard({
  command, label, tone, shape, numberOnly = false, isOpen, resultState = 'pending', answerCount, answerCountAriaLabel = 'answers',
}: {
  command: string; label: string;
  tone: 'cyan' | 'pink' | 'yellow' | 'green' | 'purple' | 'orange';
  shape?: ShapeCountShapeId; isOpen?: boolean;
  numberOnly?: boolean;
  resultState?: 'pending' | 'correct' | 'disabled';
  answerCount?: number;
  answerCountAriaLabel?: string;
}) {
  return (
    <div
      data-option-number={getCommandOptionNumber(command) ?? undefined}
      className={`gameplay-choice-card gameplay-choice-${tone} ${shape ? 'gameplay-choice-card-shape' : ''} ${numberOnly ? 'gameplay-choice-card-number-only' : ''} ${isOpen ? 'gameplay-choice-open' : ''} gameplay-choice-result-${resultState}`}
      style={{ width: '100%', height: '100%', minHeight: 0 }}
      aria-disabled={resultState === 'disabled'}
    >
      {!numberOnly ? <strong dir="ltr">{command}</strong> : null}
      {shape ? (
        <span className="gameplay-choice-shape-answer" aria-label={label} title={label}>
          <svg className="gameplay-choice-shape-svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
            {shape === 'circle'   ? <circle cx="50" cy="50" r="26" fill={SHAPE_COLORS[shape]} /> : null}
            {shape === 'square'   ? <rect x="27" y="27" width="46" height="46" rx="7" fill={SHAPE_COLORS[shape]} /> : null}
            {shape === 'triangle' ? <polygon points="50 20 78 76 22 76" fill={SHAPE_COLORS[shape]} /> : null}
            {shape === 'diamond'  ? <rect x="29" y="29" width="42" height="42" rx="6" transform="rotate(45 50 50)" fill={SHAPE_COLORS[shape]} /> : null}
            {shape === 'star'     ? <polygon points="50 16 59 39 84 39 64 55 72 80 50 66 28 80 36 55 16 39 41 39" fill={SHAPE_COLORS[shape]} /> : null}
            {shape === 'hexagon'  ? <polygon points="31 18 69 18 88 50 69 82 31 82 12 50" fill={SHAPE_COLORS[shape]} /> : null}
          </svg>
        </span>
      ) : (
        <span dir={numberOnly ? 'ltr' : undefined}>{numberOnly ? command : label}</span>
      )}
      {answerCount !== undefined ? (
        <span className="qshell-vote-count" aria-label={`${answerCount} ${answerCountAriaLabel}`}>{answerCount > 999 ? '999+' : answerCount}</span>
      ) : null}
    </div>
  );
}

// ─── ShapeMark ────────────────────────────────────────────────────────────────

export function ShapeMark({ shape }: { shape: ShapeCountShapeId }) {
  return (
    <span
      className={`gameplay-shape-mark gameplay-shape-${shape}`}
      style={{ '--shape-color': SHAPE_COLORS[shape] } as never}
    />
  );
}
