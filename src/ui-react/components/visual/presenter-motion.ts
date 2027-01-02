export const JOIN_WAVE_MS = 3000;

function ease(x: number) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function pulse(t: number, start: number, rise: number, hold: number, fall: number) {
  return ease((t - start) / rise) - ease((t - start - rise - hold) / fall);
}

// Work in stage-local coordinates. Anchor the shoes and rotate each arm
// about its shoulder, with a second pivot below the sleeve at the elbow.
export function drawPresenter(ctx: CanvasRenderingContext2D, atlas: CanvasImageSource,
  seconds: number, waveSeconds: number, playSeconds: number) {
  const t = seconds % 28;
  const wave = waveSeconds < 0 ? -1 : waveSeconds % (JOIN_WAVE_MS / 1000);
  const greeting = pulse(wave, 0, .48, 1.88, .62);
  const launch = pulse(playSeconds, 0, .22, .24, .4);
  const idle = 1 - Math.max(greeting, launch);
  const curious = idle * pulse(t, 2, .76, 1.1, .8);
  const stretch = idle * pulse(t, 9, 1.1, .74, 1.1);
  const groove = idle * pulse(t, 17, .65, 2.4, .75);
  const beat = Math.sin((t - 17) * Math.PI * 2.3);
  const nod = idle * pulse(t, 23, .4, 1, .48) * Math.sin((t - 23) * 8);
  const breath = Math.sin(seconds * 1.95);
  const sway = Math.sin(seconds * 1.34);
  const blink = [1.4, 4.15, 4.49, 13, 16.4, 21.2, 26.1].some(at => t >= at && t < at + .115);
  const closed = blink || stretch > .86 || (groove > .85 && beat > .15);
  const turn = (angle: number) => ctx.rotate(angle * Math.PI / 180);

  ctx.save();
  ctx.setTransform(ctx.canvas.width / 400, 0, 0, ctx.canvas.height / 400, 0, 0);
  ctx.clearRect(0, 0, 400, 400);
  ctx.translate(200, 363);
  ctx.transform(1, 0, .012 * sway + .039 * curious + .044 * groove * beat - .03 * greeting,
    1 + .009 * breath + .026 * stretch - .035 * groove * beat * beat + .025 * launch, 0, 0);
  ctx.translate(-200, -363);
  // Extend the neck behind the collar so a tilted chin never floats.
  ctx.fillStyle = '#381923';
  ctx.fillRect(191, 174, 18, 11);
  ctx.fillStyle = '#de712f';
  ctx.fillRect(192, 175, 16, 10);
  ctx.drawImage(atlas, 201, 552, 484, 658, 129, 179, 136, 185);

  ctx.fillStyle = '#ea8239';
  ctx.fillRect(192, 179, 16, 5);

  // Mirror local geometry once per shoulder. Draw one continuous contour
  // through the elbow instead of rotating two rectangular sprite cutouts.
  function arm(side: -1 | 1, lift: number, bend: number, wrist: number, palm: boolean) {
    ctx.save();
    ctx.translate(200 + side * 28, 203);
    ctx.scale(side, 1);
    turn(-lift);
    const angle = bend * Math.PI / 180;
    const elbow = 36;
    const x = Math.sin(angle) * 26;
    const y = elbow + Math.cos(angle) * 26;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 9);
    ctx.lineTo(0, elbow);
    ctx.lineTo(x, y);
    ctx.lineWidth = 18;
    ctx.strokeStyle = '#190f12';
    ctx.stroke();
    const skin = ctx.createLinearGradient(0, 14, x, y);
    skin.addColorStop(0, '#df6622');
    skin.addColorStop(.39, '#ffae54');
    skin.addColorStop(1, '#ff973d');
    ctx.lineWidth = 15;
    ctx.strokeStyle = skin;
    ctx.stroke();

    // The rounded sleeve hides the upper end of the arm.
    ctx.drawImage(atlas, 720, 603, 121, 138, -14, -14, 28, 32);
    ctx.translate(x, y);
    turn(-bend);
    // With the fingers pointing down, the thumb faces the torso.
    // The open palm rotates up with the forearm during a greeting.
    ctx.scale(-1, 1);
    turn(wrist);
    if (palm) ctx.drawImage(atlas, 718, 878, 147, 226, -14, -6, 31, 48);
    else ctx.drawImage(atlas, 49, 878, 117, 212, -13, -6, 25, 45);
    ctx.restore();
  }

  const swing = Math.sin((wave - .57) * 7.1);
  const raise = pulse(wave, .085, .54, 1.65, .63);
  const dance = 14 * groove;
  arm(-1, 14 + 2 * sway + 104 * stretch + dance * (1 + beat) + 38 * launch,
    -8 + 23 * stretch + 25 * launch, 0, false);
  arm(1, 14 - 2 * sway + 79 * greeting + 104 * stretch + dance * (1 - beat) + 38 * launch,
    -8 + (83 + 7 * swing) * raise + 23 * stretch + 25 * launch,
    13 * Math.sin((wave - .64) * 7.1) * raise, raise > .26);

  ctx.translate(200, 168 + 2 * nod + 2 * groove * beat);
  turn(1.6 * sway - 10 * curious - 7 * greeting + 6 * groove * beat + 3 * nod);
  ctx.scale(1 - .06 * curious, 1 - .035 * nod);
  ctx.drawImage(atlas, closed ? 670 : 173, 19, 412, 485, -63 - 3 * curious, -131, 126, 148);
  ctx.restore();
}
