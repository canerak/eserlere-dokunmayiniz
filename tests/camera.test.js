import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBackCamera } from '../src/camera.js';

const cams = (labels) => labels.map((label, i) => ({ kind: 'videoinput', label, deviceId: 'id' + i }));

test('an iPhone Pro in English: the plain back camera, not the triple one that hops lenses', () => {
  const list = cams(['Front Camera', 'Back Triple Camera', 'Back Dual Wide Camera', 'Back Ultra Wide Camera', 'Back Telephoto Camera', 'Back Camera', 'Desk View Camera']);
  assert.equal(pickBackCamera(list), 'id5');
});

test('an iPhone Pro in Turkish', () => {
  const list = cams(['Ön Kamera', 'Arka Üçlü Kamera', 'Arka İkili Geniş Kamera', 'Arka Ultra Geniş Kamera', 'Arka Telefoto Kamera', 'Arka Kamera']);
  assert.equal(pickBackCamera(list), 'id5');
});

test('no labels yet, or nothing that reads as a back camera: left to facingMode', () => {
  assert.equal(pickBackCamera(cams(['', ''])), null);
  assert.equal(pickBackCamera(cams(['FaceTime HD Camera'])), null);
  assert.equal(pickBackCamera([{ kind: 'audioinput', label: 'Back Microphone', deviceId: 'm' }]), null);
});

test('a phone without a lens-hopping camera is left to the browser', () => {
  assert.equal(pickBackCamera(cams(['camera2 1, facing front', 'camera2 0, facing back', 'camera2 2, facing back'])), null);
});
