import * as THREE from 'three';

/** Garments follow the upper spine, in the same local frame as the existing clothing. */
export type Uniform = 'hide' | 'bronze' | 'mail' | 'plate' | 'mantle' | 'scout' | 'coat' | 'field' | 'expedition' | 'signals';

const HIDE = '#73442c', SEAM = '#3d2a20', STRAW = '#d9bd86', COPPER = '#ae713c';
const BRASS = '#d9ad5f', STEEL = '#838e95', RIM = '#c4c9bd', SLATE = '#414955';
const SERGE = '#505942', WEB = '#91866b', OLIVE = '#343930';

/** Build each pattern once, then skin copies with the rest of the accessories. */
export function uniform(style: Uniform) {
  const neutral: THREE.BufferGeometry[] = [], team: THREE.BufferGeometry[] = [];
  function put(g: THREE.BufferGeometry, paint: string | null, trim = false) {
    g.userData.trim = trim;
    if (paint === null) { team.push(g); return; }
    const c = new THREE.Color(paint);
    const colors = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) c.toArray(colors, i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.userData.metal = paint === BRASS || paint === STEEL || paint === COPPER || paint === RIM;
    neutral.push(g);
  }
  function band(top: number, bottom: number, y: number, h: number, paint: string | null, trim = false) {
    put(new THREE.CylinderGeometry(top, bottom, h, 12).scale(1, 1, .78).translate(0, y, -.019), paint, trim);
  }
  function patch(x: number, y: number, z: number, w: number, h: number, d: number,
    paint: string | null, angle = 0, trim = false) {
    put(new THREE.BoxGeometry(w, h, d).rotateZ(angle).translate(x, y, z), paint, trim);
  }
  function catchPlate(x: number, y: number, z: number, r: number) {
    put(new THREE.CylinderGeometry(r, r, .016, 8).rotateX(Math.PI / 2).translate(x, y, z), BRASS, true);
  }

  if (style === 'field' || style === 'expedition' || style === 'signals') {
    // Distinct pack profiles remain legible from the overhead camera.
    const tall = style === 'signals', roll = style === 'expedition';
    band(.232, .191, -.059, .373, SERGE);
    band(.197, .202, -.213, .064, OLIVE);
    patch(0, -.025, .168, .318, tall ? .468 : .338, .182, OLIVE);
    patch(0, tall ? .126 : .071, .186, .336, .071, .191, null);
    patch(0, -.061, .27, .225, .127, .034, SERGE);
    for (const s of [-1, 1]) {
      patch(s*.12, -.037, -.162, .048, .362, .047, WEB, -s*.15);
      patch(s*.081, -.154, -.188, .141, .123, .063, OLIVE);
      patch(s*.081, -.117, -.22, .143, .04, .021, SERGE, 0, true);
      patch(s*.11, -.022, .274, .029, .296, .019, WEB, 0, true);
      patch(s*.138, .055, -.194, .057, .039, .016, SLATE, 0, true);
    }
    if (roll) put(new THREE.CylinderGeometry(.083, .083, .446, 10).rotateZ(Math.PI/2).translate(0, .151, .204), WEB);
    if (tall) patch(-.15, .214, .223, .012, .377, .012, OLIVE);
  } else if (style === 'coat') {
    band(.226, .18, -.068, .401, null);
    band(.188, .196, -.224, .061, SEAM);
    band(.136, .17, .142, .072, SLATE);
    for (const s of [-1, 1]) {
      patch(s*.096, -.044, -.172, .047, .407, .025, STRAW, s*.41);
      patch(s*.208, .13, -.005, .154, .048, .186, BRASS);
      patch(s*.205, .098, -.008, .149, .031, .171, STRAW, 0, true);
      for (let i = 0; i < 4; i++) catchPlate(s*.047, .088-i*.067, -.193, .015);
    }
    patch(0, -.216, -.183, .081, .062, .024, BRASS);
    patch(0, -.038, .165, .311, .348, .142, HIDE);
    put(new THREE.CylinderGeometry(.067, .067, .38, 9).rotateZ(Math.PI/2).translate(0, .135, .17), STRAW);
    for (const x of [-.11, .11]) patch(x, -.012, .24, .028, .356, .019, SEAM, 0, true);
  } else if (style === 'mantle' || style === 'scout') {
    band(.159, .284, .077, .153, style === 'scout' ? HIDE : null);
    band(.276, .29, .009, .026, STRAW, true);
    band(.143, .168, .169, .063, style === 'scout' ? null : SEAM);
    catchPlate(-.14, .078, -.177, .042);
    patch(0, -.132, .138, .368, .495, .068, style === 'scout' ? null : HIDE);
    patch(0, -.353, .14, .376, .04, .074, STRAW, 0, true);
  } else {
    const bronze = style === 'bronze', mail = style === 'mail', hide = style === 'hide';
    const metal = hide ? HIDE : bronze ? COPPER : mail ? SLATE : STEEL;
    const edge = bronze || hide ? BRASS : RIM;
    band(.239, .194, -.04, .355, metal);
    band(.167, .239, .151, .055, metal);
    band(.19, .218, -.237, .077, SEAM);
    band(.214, .23, -.304, .078, null);
    band(.226, .23, -.339, .015, edge, true);
    patch(0, -.23, -.19, .085, .069, .034, BRASS);
    for (const s of [-1, 1]) {
      put(new THREE.SphereGeometry(.116, 8, 4, 0, Math.PI * 2, 0, 1.93)
        .scale(1.04, .77, 1.34).translate(s*.226, .086, -.018), metal);
      put(new THREE.CylinderGeometry(.118, .124, .041, 9).scale(1, 1, 1.34)
        .translate(s*.227, .054, -.018), edge, true);
      patch(s*.115, .079, -.169, .048, .169, .024, SEAM, -s*.22);
      catchPlate(s*.097, .027, -.187, .025);
    }
    if (mail || hide) {
      for (let j = 0; j < 4; j++) band(.237-.012*j, .233-.012*j, .028-j*.056, .03, hide ? SEAM : STEEL, true);
    } else {
      for (const s of [-1, 1]) patch(s*.049, -.053, -.203, .024, .155, .024, edge, -s*.65, true);
      catchPlate(0, .039, -.211, .031);
    }
  }
  return { neutral, team };
}
