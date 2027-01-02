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
  const blink = [1.4, 5.6, 5.93, 13, 16.4, 21.2, 26.1].some(at => t >= at && t < at + .115);
  const closed = blink || stretch > .86 || (groove > .85 && beat > .15);
  const turn = (angle: number) => ctx.rotate(angle * Math.PI / 180);

  ctx.save();
  ctx.setTransform(ctx.canvas.width / 400, 0, 0, ctx.canvas.height / 400, 0, 0);
  ctx.clearRect(0, 0, 400, 400);
  ctx.translate(200, 363);
  ctx.transform(1, 0, .012 * sway + .039 * curious + .044 * groove * beat - .03 * greeting,
    1 + .009 * breath + .026 * stretch - .035 * groove * beat * beat + .025 * launch, 0, 0);
  ctx.translate(-200, -363);
  ctx.drawImage(atlas, 201, 552, 484, 658, 129, 179, 136, 185);

  function arm(side: number, lift: number, bend: number, open: boolean) {
    ctx.save();
    ctx.translate(200 + side * 28, 201);
    ctx.scale(side, 1);
    turn(-lift);
    const x = open ? 716 : 49;
    const w = open ? 149 : 134;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-16, -16, 32, 55, [0, 0, 13, 13]);
    ctx.clip();
    ctx.drawImage(atlas, x, 602, w, 221, -16, -16, 32, 55);
    ctx.restore();
    ctx.translate(0, 30);
    turn(-bend);
    ctx.beginPath();
    ctx.roundRect(-16, -7, 32, 90, [13, 13, 0, 0]);
    ctx.clip();
    ctx.drawImage(atlas, x, 777, w, open ? 328 : 313, -16, -7, 32, open ? 82 : 78);
    ctx.restore();
  }
  const swing = 14 * Math.sin((wave - .48) * 7.5);
  arm(-1, 12 + 3 * sway + 105 * stretch + 16 * groove * (1 + beat) + 42 * launch,
    -7 + 17 * stretch + 24 * launch, false);
  arm(1, 12 - 3 * sway + 95 * greeting + 105 * stretch + 16 * groove * (1 - beat) + 42 * launch,
    -7 + (55 + swing) * greeting + 17 * stretch + 24 * launch, greeting > .36);

  ctx.translate(200, 188 + 4 * nod + 2 * groove * beat);
  turn(1.6 * sway - 10 * curious - 7 * greeting + 6 * groove * beat + 3 * nod);
  ctx.scale(1 - .06 * curious, 1 - .035 * nod);
  ctx.drawImage(atlas, closed ? 670 : 173, 19, 412, 485, -65 - 5 * curious, -133, 130, 153);
  ctx.restore();
}
