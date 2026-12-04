import { workshopValencyColour } from './workshop-tiles.js';

export function startStoryVideo(filename) {
  if (typeof MediaRecorder === 'undefined') throw Error('Video export requires a browser with canvas recording.');
  const formats = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  const mimeType = formats.find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw Error('This browser does not support storyboard video export.');
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const context = canvas.getContext('2d', { alpha: false });
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6500000 });
  const chunks = [];
  let save = true;
  let resolve;
  let reject;
  const done = new Promise((yes, no) => { resolve = yes; reject = no; });
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  recorder.onerror = event => reject(event.error || Error('The browser’s video recorder stopped.'));
  recorder.onstop = () => {
    stream.getTracks().forEach(track => track.stop());
    if (save && chunks.length) {
      const url = URL.createObjectURL(new Blob(chunks, { type: mimeType.split(';')[0] }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename + (mimeType.includes('mp4') ? '.mp4' : '.webm');
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    resolve();
  };

  function frame(source, title, subtitle, detail, mix, highlightedValency) {
    context.fillStyle = '#242424';
    context.fillRect(0, 0, 1920, 1080);
    const ratio = Math.min(1920 / source.width, 1080 / source.height);
    const w = source.width * ratio, h = source.height * ratio;
    context.drawImage(source, (1920 - w) / 2, (1080 - h) / 2, w, h);
    context.fillStyle = '#242424';
    context.fillRect(0, 0, 1920, 82);
    context.fillRect(0, 1010, 1920, 70);
    context.fillStyle = '#f2f0ec';
    context.font = '600 30px system-ui';
    context.fillText(title, 44, 53);
    context.font = '22px system-ui';
    context.textAlign = 'right';
    context.fillText(subtitle, 1876, 53);
    context.textAlign = 'left';
    context.fillText(detail, 44, 1054);
    for (const degree of [2, 3, 4]) {
      context.fillStyle = !highlightedValency || highlightedValency === degree ? workshopValencyColour(degree) : '#9798a1';
      context.fillText('V' + degree + '  ' + mix[degree], 1495 + (degree - 2) * 126, 1054);
    }
  }

  return { frame, done, start: () => recorder.start(), stop(download = true) {
    save = download;
    if (recorder.state !== 'inactive') recorder.stop();
  } };
}
