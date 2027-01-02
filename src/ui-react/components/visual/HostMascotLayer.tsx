import { standings } from '../gameplay/scoreboard/result-moments';
import { getScoringRevealKey, useRoundRevealCompletion } from '../gameplay/shared/RoundRevealCompletionContext';
import { useEffect, useRef, useState } from 'react';
import { useGame } from '../../context/GameContext';
import { useTwitchConnection } from '../../context/TwitchConnectionContext';
import { PrivateStreamerAnswerDock } from '../streamer/PrivateStreamerAnswerDock';

import { LobbyPresenter } from './LobbyPresenter';
import { JOIN_WAVE_MS } from './presenter-motion';

const RUNTIME = './assets/game/runtime';

const hostWelcomeOpenAsset = `${RUNTIME}/host/host_welcome_open.png`;
const hostWelcomeBlinkAsset = `${RUNTIME}/host/host_welcome_blink.png`;
const hostThinkingOpenAsset = `${RUNTIME}/host/host_thinking_open.png`;
const hostThinkingBlinkAsset = `${RUNTIME}/host/host_thinking_blink.png`;
const hostHurryOpenAsset = `${RUNTIME}/host/host_hurry_open.png`;
const hostHurryBlinkAsset = `${RUNTIME}/host/host_hurry_blink.png`;
const hostResultWinnerOpenAsset = `${RUNTIME}/host/host_result_winner_open.png`;
const hostResultWinnerBlinkAsset = `${RUNTIME}/host/host_result_winner_blink.png`;
const hostResultRunnerUpOpenAsset = `${RUNTIME}/host/host_result_runnerup_open.png`;
const hostResultRunnerUpBlinkAsset = `${RUNTIME}/host/host_result_runnerup_blink.png`;

type Pose = 'wave' | 'shock' | 'cheer' | 'cup';

function Reaction({ pose, line }: { pose: Pose; line?: string }) {
  return <span className="sobhi-reaction" data-pose={pose}>
    <span className="sobhi-sprite" />
    {line && <span className="sobhi-line">{line}</span>}
  </span>;
}

export function HostMascotLayer({ scene }: { scene: 'lobby' | 'minigame' }) {
  const { snapshot } = useGame();
  const { status } = useTwitchConnection();
  const { completedScoringRevealKey } = useRoundRevealCompletion();
  const isLobbyHostActive = scene === 'lobby';
  const [isAcknowledging, setIsAcknowledging] = useState(false);
  const previousJoinCount = useRef(snapshot.citizens.length);
  const reactionTimerRef = useRef<number | null>(null);

  const [waving, setWaving] = useState(false);
  const queuedWave = useRef(false);

  // Finish the current greeting before replaying once for a burst of arrivals.
  useEffect(() => {
    if (!waving || scene !== 'lobby') {
      queuedWave.current = false;
      if (waving) setWaving(false);
      return;
    }
    const timer = window.setInterval(() => {
      if (queuedWave.current) queuedWave.current = false;
      else setWaving(false);
    }, JOIN_WAVE_MS);
    return () => window.clearInterval(timer);
  }, [waving, scene]);

  // A pre-existing crowd on first mount must not trigger a welcome burst.
  useEffect(() => {
    const count = snapshot.citizens.length;
    if (count > previousJoinCount.current && scene === 'lobby') {
      if (waving) queuedWave.current = true;
      else setWaving(true);
    }
    previousJoinCount.current = count;
  }, [snapshot.citizens.length, scene, waving]);

  useEffect(() => {
    const acknowledgePlay = () => {
      if (scene !== 'lobby' || waving) return;
      setIsAcknowledging(true);
      if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = window.setTimeout(() => setIsAcknowledging(false), 880);
    };
    window.addEventListener('ta7ady:lobby-play-selected', acknowledgePlay);
    return () => window.removeEventListener('ta7ady:lobby-play-selected', acknowledgePlay);
  }, [scene, waving]);

  useEffect(() => () => {
    if (reactionTimerRef.current !== null) window.clearTimeout(reactionTimerRef.current);
  }, []);
  const isMiniGameScene = scene === 'minigame';
  const isIntroHostActive = isMiniGameScene && snapshot.tour.phase === 'mini_game_intro';
  const isQuestionHostActive = isMiniGameScene && snapshot.tour.phase === 'answer_window_open';
  const isPresenterHostActive = isMiniGameScene && (snapshot.tour.phase === 'tour_starting' || snapshot.tour.phase === 'scoring');
  const isResultHostActive = isMiniGameScene && snapshot.tour.phase === 'tour_complete';
  const isQuestionHalfTime = isQuestionHostActive
    && snapshot.tour.phaseDurationMs > 0
    && snapshot.tour.phaseRemainingMs <= Math.max(5000, snapshot.tour.phaseDurationMs / 2);
  const questionOpenAsset = isQuestionHalfTime ? hostHurryOpenAsset : hostThinkingOpenAsset;
  const questionBlinkAsset = isQuestionHalfTime ? hostHurryBlinkAsset : hostThinkingBlinkAsset;
  const scoreRows = snapshot.tourAwards.scoreboardRows.length > 0 ? snapshot.tourAwards.scoreboardRows : snapshot.tourScoreboardRows;
  const { tour, miniGame } = snapshot;
  const ar = snapshot.locale === 'ar';
  const ready = tour.phase === 'scoring' && miniGame.status === 'scored'
    && (!miniGame.hasRound || completedScoringRevealKey === getScoringRevealKey(tour.tourId, tour.roundNumber, miniGame.questionId));
  const table = ready || isResultHostActive
    ? standings(isResultHostActive ? scoreRows : snapshot.tourScoreboardRows, tour.roundNumber) : null;
  const streamer = status.accountUserId;
  const champion = isResultHostActive && snapshot.activeSessionMode !== null && (table?.first?.total ?? 0) > 0;
  const didStreamerWin = Boolean(champion && streamer && table?.first?.twitchUserId === streamer);
  const played = ready && miniGame.answerRecords.some(a => a.twitchUserId === streamer);
  const own = played ? snapshot.lastRoundAwards.find(a => a.twitchUserId === streamer) : undefined;
  const lostLead = table?.changed && table.previous?.twitchUserId === streamer;
  const everyoneMissed = ready && miniGame.answerRecords.length > 1
    && miniGame.correctOfficialCount + miniGame.correctSpectatorCount === 0;
  const shocked = lostLead || everyoneMissed || (played && !own?.isCorrect && own?.scoreOutcome !== 'partial');
  const pose = shocked ? 'shock' : own?.isCorrect || miniGame.correctOfficialCount === 1 ? 'cheer' : 'wave';
  const lastLineAt = useRef(-Infinity);
  const [allowLine, setAllowLine] = useState(false);
  useEffect(() => {
    if (!ready) { setAllowLine(false); return; }
    const now = performance.now();
    if (now - lastLineAt.current >= 12000) {
      lastLineAt.current = now;
      setAllowLine(true);
    }
  }, [ready, tour.roundNumber]);
  const line = lostLead ? (ar ? 'راحت الصدارة!' : 'My lead!')
    : everyoneMissed ? (ar ? 'ولا واحد؟!' : 'Nobody?!')
    : shocked ? (ar ? 'كنت عارفها!' : 'I knew it!')
    : own?.isCorrect ? (ar ? 'أيوه كده!' : 'Nailed it!') : undefined;
  const resultOpenAsset = didStreamerWin ? hostResultWinnerOpenAsset : hostResultRunnerUpOpenAsset;
  const resultBlinkAsset = didStreamerWin ? hostResultWinnerBlinkAsset : hostResultRunnerUpBlinkAsset;

  const presenterOpenAsset = hostResultWinnerOpenAsset;
  const presenterBlinkAsset = hostResultWinnerBlinkAsset;

  if (!isLobbyHostActive && !isIntroHostActive && !isQuestionHostActive && !isPresenterHostActive && !isResultHostActive) {
    return null;
  }

  const greeting = waving || isAcknowledging;
  return (
    <>
      {isLobbyHostActive ? (
        <div className="concert-host-mascot-stage-layer" aria-hidden="true">
          <span className="concert-host-stage-beam concert-host-stage-beam-left" />
          <span className="concert-host-stage-beam concert-host-stage-beam-right" />
          <span className="concert-host-floor-pool concert-host-floor-pool-front" />
          <div className={`concert-host-mascot concert-host-mascot-front ${greeting ? 'premium-host-reacting' : ''}`}>
            <span className="concert-host-mascot-shadow" />
            <LobbyPresenter waving={waving} playing={isAcknowledging} />
            <img className="concert-host-mascot-pose concert-host-mascot-open" src={hostWelcomeOpenAsset} alt="" draggable={false} />
            <img className="concert-host-mascot-pose concert-host-mascot-blink" src={hostWelcomeBlinkAsset} alt="" draggable={false} />
          </div>
        </div>
      ) : null}

      {isIntroHostActive ? (
        <div className="concert-host-presenter-layer concert-host-presenter-layer-intro" aria-hidden="true">
          <span className="concert-host-presenter-floor-pool" />
          <div className="concert-host-presenter-mascot">
            <span className="concert-host-presenter-shadow" />
            <img className="concert-host-presenter-pose concert-host-presenter-open" src={presenterOpenAsset} alt="" draggable={false} />
            <img className="concert-host-presenter-pose concert-host-presenter-blink" src={presenterBlinkAsset} alt="" draggable={false} />
          </div>
        </div>
      ) : null}

      {isPresenterHostActive ? (
        <div className="concert-host-presenter-layer concert-host-presenter-layer-side" aria-hidden="true">
          <span className="concert-host-presenter-floor-pool" />
          <div className="concert-host-presenter-mascot">
            {ready && <Reaction key={tour.roundNumber} pose={pose} line={allowLine ? line : undefined} />}
            <span className="concert-host-presenter-shadow" />
            <img className="concert-host-presenter-pose concert-host-presenter-open" src={presenterOpenAsset} alt="" draggable={false} />
            <img className="concert-host-presenter-pose concert-host-presenter-blink" src={presenterBlinkAsset} alt="" draggable={false} />
          </div>
        </div>
      ) : null}

      {isQuestionHostActive ? (
        <div className={`concert-host-question-layer ${isQuestionHalfTime ? 'concert-host-question-layer-urgent' : ''}`} aria-hidden="true">
          <span className="concert-host-question-floor-pool" />
          <div className="concert-host-question-mascot" data-countdown={snapshot.tour.phaseRemainingMs <= 5000}>
            <span className="concert-host-question-shadow" />
            <img className="concert-host-question-pose concert-host-question-open" src={questionOpenAsset} alt="" draggable={false} />
            <img className="concert-host-question-pose concert-host-question-blink" src={questionBlinkAsset} alt="" draggable={false} />
          </div>
        </div>
      ) : null}

      {/* V31: the only host-answer mount, shared by every mini-game.
          Keep it on the 16:9 stage next to the presenter, never in the
          desktop overlay (which previously rendered the old floating dock).
          Interactive content deliberately stays outside aria-hidden layers. */}
      {isQuestionHostActive ? (
        <div className="qshell-host-bubble-v20">
          <PrivateStreamerAnswerDock />
        </div>
      ) : null}

      {isResultHostActive ? (
        <div className={`concert-host-result-layer ${didStreamerWin ? 'concert-host-result-layer-winner' : 'concert-host-result-layer-runnerup'}`} aria-hidden="true">
          <span className="concert-host-result-floor-pool" />
          <div className="concert-host-result-mascot">
            <span className="concert-host-result-shadow" />
            {champion && <Reaction pose={didStreamerWin ? 'cup' : 'cheer'} line={didStreamerWin ? (ar ? 'الكأس بتاعي!' : 'My trophy!') : (ar ? 'عاش يا بطل!' : 'Bravo!')} />}
            <img className="concert-host-result-pose concert-host-result-open" src={resultOpenAsset} alt="" draggable={false} />
            <img className="concert-host-result-pose concert-host-result-blink" src={resultBlinkAsset} alt="" draggable={false} />
          </div>
        </div>
      ) : null}
    </>
  );
}
