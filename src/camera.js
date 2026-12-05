// Which camera to open. On an iPhone with several back lenses, asking for "the back camera" gets a virtual camera
// that hops between lenses by itself: when a hand comes close it moves to the wide-angle macro lens, the picture
// shifts a little and the focus goes with it. The plain back camera, opened by its id, stays on one lens.
// Pure: it only reads the device list (labels appear once the camera has been allowed).

const BACK = /back|rear|arka|environment/i;
const VIRTUAL = /dual|triple|[iİ]kili|[üÜ]çlü/i;
const OTHER_LENS = /dual|triple|ultra|tele|desk|[iİ]kili|[üÜ]çlü|masa/i;   // virtual cameras and the other single lenses

/**
 * The id of the plain back camera among `devices` (from enumerateDevices), or null to leave the choice to the browser:
 * when no lens-hopping camera is listed (most phones other than an iPhone Pro), or none can be told apart.
 */
export function pickBackCamera(devices) {
  if (!devices.some((d) => d.kind === 'videoinput' && VIRTUAL.test(d.label || ''))) return null;
  const plain = devices.filter((d) => d.kind === 'videoinput' && d.label && BACK.test(d.label) && !OTHER_LENS.test(d.label));
  if (!plain.length) return null;
  plain.sort((a, b) => a.label.length - b.label.length);
  return plain[0].deviceId;
}
