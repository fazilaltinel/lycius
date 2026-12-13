import { EntityKind as E } from '../data/entities';
import type { RenderEnt } from './entities';
import { ALLOY, CANVAS, Craft, GLASS, METAL, Point, TEAM } from './craft';

const DARK = '#2d373f', SILVER = '#b1babb', NAVY = '#354b5b', GLINT = '#1a384b', OCHRE = '#d9ab58';
type Section = [z: number, center: number, halfWidth: number, halfHeight: number];

// Successive oval cross-sections preserve a rounded outline at the nose and canopy.
function body(m: Craft, paint: string, sections: Section[], x = 0, finish = ALLOY) {
  let previous: Point[] | undefined;
  for (const [z, y, a, b] of sections) {
    const ring: Point[] = [];
    for (let i = 0; i < 10; i++) {
      const angle = Math.PI * .2 * i;
      ring.push([x + Math.sin(angle)*a, y + Math.cos(angle)*b, z]);
    }
    if (previous) m.join(paint, previous, ring, finish);
    else m.panel(paint, ring, finish);
    previous = ring;
  }
  m.panel(paint, previous!, finish);
}

function canopy(m: Craft, z: number, y: number, w: number, h: number, len: number) {
  body(m, GLINT, [[z-len*.54,y,.031,.017],[z-len*.24,y,w,h*.88],[z+len*.18,y,w,h],[z+len*.5,y,w*.68,.026]],0,GLASS);
  for (const offset of [-.24, .18]) {
    const at = z + len * offset;
    const rise = h * (offset < 0 ? .88 : 1);
    for (const side of [-1,1]) {
      const shoulder: Point = [side*w*.61, y+rise*.846, at];
      m.rod(DARK,[side*w, y, at],shoulder,.009,4);
      m.rod(DARK,shoulder,[0,y+rise+.005,at],.009,4);
    }
  }
  for (const side of [-1,1]) {
    m.rod(DARK,[side*.03,y,z-len*.54],[side*w*.61,y+h*.75,z-len*.24],.007,4);
    m.rod(DARK,[side*w*.61,y+h*.85,z+len*.18],[side*w*.65,y+.018,z+len*.5],.007,4);
    m.rod(SILVER,[side*w,y,z-len*.24],[side*w,y,z+len*.18],.009,4);
  }
  m.rod(SILVER,[0,y+h*.89,z-len*.24],[0,y+h,z+len*.18],.006,4);
}

function wing(m: Craft, paint: string, y: number, z: number, span: number, chord: number, sweep: number, trim = true, finish = ALLOY) {
  for (const s of [-1,1]) {
    const at = (t: number): Point[] => {
      const x = t * s * span / 2, cy = y + t*t*.042, front = z + t * sweep;
      const d = chord * (1 - t * (sweep > .27 ? .7 : .32) - Math.max(0,t-.93)*2.9);
      return [[x,cy,front],[x,cy+.022,front+d*.27],[x,cy+.009,front+d],[x,cy-.012,front+d*.88],[x,cy-.015,front+d*.19]];
    };
    let prev = at(0);
    for (const t of [.62, .72, .89, .93, 1]) {
      const next = at(t);
      m.join(trim && (t === .72 || t === 1) ? TEAM : t === .93 ? SILVER : paint, prev, next, finish);
      prev = next;
    }
    m.panel(paint,prev,METAL);
    if (trim) {
      // Leading-edge strips and inset panels follow the wing taper.
      for (const [l, r] of [[.15,.62],[.72,.89]]) {
        const a = at(l), b = at(r);
        const edge = (q: Point[], k: number): Point => [q[0][0], q[0][1]+.002+.022*k, q[0][2]+(q[1][2]-q[0][2])*k];
        m.panel(finish === CANVAS ? '#855d36' : SILVER, [edge(a,0),edge(b,0),edge(b,.28),edge(a,.28)],METAL);
      }
      const a = at(.166), b = at(.86);
      const seam = (q: Point[]): Point => [q[1][0],q[2][1]+.006,q[1][2]*.21+q[2][2]*.79];
      m.rod(DARK,seam(a),seam(b),.004,4);
      const center = at(.525);
      const x = center[1][0], cy = center[1][1], cz = center[1][2]+.036;
      // A concentric bronze and cloth badge stays readable when the craft is banking.
      m.rod(OCHRE,[x,cy-.005,cz],[x,cy+.005,cz],.058,10);
      m.rod(TEAM,[x,cy+.005,cz],[x,cy+.008,cz],.042,10);
      m.rod(SILVER,[x,cy+.008,cz],[x,cy+.01,cz],.016,8);
    }
  }
}

function fin(m: Craft, x: number, z: number, y: number, height: number, length: number, tilt = 0) {
  const base: Point[] = [[x-.018,y,z],[x+.018,y,z],[x+.018,y,z+length],[x-.018,y,z+length]];
  const tip: Point[] = [[x+tilt-.009,y+height,z+length*.56],[x+tilt+.009,y+height,z+length*.56],
    [x+tilt+.009,y+height,z+length*1.12],[x+tilt-.009,y+height,z+length*1.12]];
  m.join(TEAM, base, tip, METAL);
  m.panel(SILVER,tip,METAL);
}

function propeller(m: Craft, x: number, y: number, z: number, radius: number, blades: number) {
  m.rod(OCHRE,[x,y,z+.038],[x,y,z-.056],.053,8,.012,METAL);
  m.motion = [3,x,y,0];
  for (let i = 0; i < blades; i++) {
    const a = i * 2 * Math.PI / blades;
    const point = (r: number, w: number): Point => [x + r*Math.cos(a)-w*Math.sin(a), y+r*Math.sin(a)+w*Math.cos(a), z];
    m.panel(DARK,[point(.024,-.009),point(radius,-.019),point(radius,.012),point(.024,.01)],METAL);
    m.panel(OCHRE,[point(radius,-.019),point(radius+.026,-.016),point(radius+.026,.009),point(radius,.012)]);
  }
  m.motion = [0,0,0,0];
}

// The early fixed undercarriage stays out in flight. Later wheels fold into the body.
function wheels(m: Craft, kind: E) {
  const early = kind === E.Biplane, modern = kind === E.JetFighter || kind === E.StealthBomber;
  if (!early) m.motion = [7,0,.136,0];
  const wheel = (x: number, z: number, r: number) => {
    const h = r - .093;
    m.rod(DARK,[x*.66,z > .4 ? .19 : .131,z+.026],[x,h,z],.014,5,.011,METAL);
    m.rod('#25272a',[x-.021,h,z],[x+.021,h,z],r,10);
    m.rod(SILVER,[x-.023,h,z],[x+.023,h,z],r*.48,7,r*.48,METAL);
  };
  for (const side of [-1,1]) wheel(side * (early ? .139 : .198), modern ? .078 : -.205, .053);
  wheel(0, modern ? -.414 : .433, .034);
  m.motion = [0,0,0,0];
}

function plane(m: Craft, kind: E) {
  const early = kind === E.Biplane, jet = kind === E.JetFighter, twin = kind === E.Bomber, heavy = kind === E.HeavyBomber;
  const paint = early ? '#b98b4d' : jet ? '#788d9e' : heavy ? '#859493' : twin ? '#676d52' : '#536658';
  const y = .169;
  const nose = heavy ? -.79 : jet ? -.88 : twin ? -.71 : -.58;
  const tail = jet || heavy ? .74 : twin ? .69 : .58;
  const w = early ? .099 : heavy ? .142 : .113;
  body(m, paint, [[nose,y,jet ? .007 : .067,jet ? .009 : .056],
    [nose+.07,y,jet ? .042 : .091,jet ? .04 : .094],[nose+(jet ? .28 : .134),y,w,.115],[-.048,y,w*1.08,.132],
    [.17,y,w,.112],[tail-.14,.194,.047,.056],[tail,.215,.022,.034]],0,early ? CANVAS : ALLOY);
  canopy(m, jet ? -.274 : twin || heavy ? -.427 : -.018, y+.103, w*.73, .091, jet ? .43 : .284);
  if (!jet) {
    const tailBand = tail - .221;
    body(m,TEAM,[[tailBand-.039,.186,.073,.08],[tailBand+.028,.191,.063,.068]]);
  }
  const span = heavy ? 2.39 : twin ? 2.035 : jet ? 1.53 : 1.475;
  wing(m, paint, y-.045, jet ? -.357 : -.289, span, jet ? .79 : heavy ? .49 : .373, jet ? .522 : heavy ? .267 : twin ? .091 : early ? .016 : .13, true, early ? CANVAS : ALLOY);
  wing(m, paint, .206, tail-.234, jet ? .86 : .665, .235, jet ? .163 : .073, false);
  if (jet) {
    for (const s of [-1,1]) {
      body(m, NAVY, [[-.301,.135,.074,.055],[.161,.155,.082,.086],[.646,.18,.054,.049]],s*.139);
      const x = s*.139;
      m.rod(SILVER,[x,.135,-.302],[x,.135,-.323],.068,10,.062,METAL);
      m.rod('#1b232b',[x,.135,-.323],[x,.135,-.326],.051,10);
      m.rod(DARK,[x,.18,.614],[x,.18,.722],.061,10,.05,METAL);
      m.rod('#171f28',[x,.18,.722],[x,.18,.724],.041,10);
      m.panel(NAVY,[[s*.08,.216,-.397],[s*.37,.158,-.038],[s*.174,.221,.153],[s*.062,.256,-.046]],ALLOY);
      fin(m,s*.138,.283,.217,.218,.319,s*.074);
    }
  } else {
    fin(m,0,tail-.268,.21,early ? .175 : .232,.26);
    if (twin || heavy) {
      for (const x of heavy ? [-.757,-.363,.363,.757] : [-.407,.407]) {
        const front = -.479 + Math.abs(x) * (heavy ? .229 : .04);
        body(m,paint,[[front,.139,.063,.067],[front+.095,.139,.082,.087],[front+.381,.137,.049,.052]],x);
        m.rod(DARK,[x,.139,front-.01],[x,.139,front+.03],.072,8,.079,METAL);
        m.rod(SILVER,[x,.139,front+.03],[x,.139,front+.043],.079,8,.08,METAL);
        propeller(m,x,.139,front-.023,.155,3);
      }
      for (const s of [-1,1]) for (let j = 0; j < 4; j++) {
        m.box(GLINT,s*w,.19,-.196+j*.087,.018,.046,.055,GLASS);
      }
    } else {
      body(m,DARK,[[nose-.014,y,.085,.083],[nose+.086,y,.101,.109]]);
      m.rod(SILVER,[0,y,nose-.019],[0,y,nose-.006],.091,10,.094,METAL);
      for (const side of [-1,1]) for (let i = 0; i < 5; i++) {
        const x = side * (.101 + i*.003);
        m.box(DARK,x,.19,nose+.122+i*.033,.012,.035,.017);
      }
      propeller(m,0,y,nose-.044,.208,early ? 2 : 3);
    }
  }
  if (early) {
    wing(m,'#ceb079',.427,-.312,1.53,.326,.055,true,CANVAS);
    for (const s of [-1,1]) for (const x of [.256,.594]) {
      for (const z of [-.18,-.005]) m.rod(DARK,[s*x,.134,z],[s*x,.441,z-.034],.012,4);
      m.rod(SILVER,[s*x,.137,-.18],[s*x,.441,-.039],.005,3);
    }
  }
}

function flyingWing(m: Craft) {
  body(m,DARK,[[-.628,.125,.031,.03],[-.284,.146,.212,.113],[.193,.13,.194,.071],[.395,.11,.064,.027]]);
  canopy(m,-.294,.215,.118,.068,.254);
  for (const side of [-1,1]) {
    const at = (t: number, end: number): Point[] => {
      const x = side*t*1.216, start = -.61 + 1.046*t;
      return [[x,.119,start],[x,.193-.062*t,start+.122],[x,.124,end],[x,.087,start+.136]];
    };
    const x = side*.242;
    body(m,NAVY,[[-.24,.176,.08,.041],[-.116,.184,.102,.066],[.146,.155,.077,.025]],x);
    m.box('#171f28',x,.186,-.242,.146,.049,.009);
    m.box(SILVER,x,.207,-.239,.167,.008,.029,METAL);
    m.box(DARK,x,.148,.182,.14,.021,.105,METAL);
    let last = at(0,.41);
    for (const [t,end] of [[.27,.216],[.41,.402],[.54,.264],[.72,.495],[.82,.423],[.93,.546],[1,.578]]) {
      const next = at(t,end);
      m.join(t === .93 ? TEAM : t === .41 ? NAVY : DARK,last,next,ALLOY);
      last = next;
    }
    m.panel(DARK,last,METAL);
    for (const [l,r] of [[.3,.41],[.55,.72],[.83,.93]]) {
      const a = at(l,0), b = at(r,0);
      m.panel('#52606a',[a[0],b[0],[b[0][0],b[0][1]+.01,b[0][2]+.025],[a[0][0],a[0][1]+.015,a[0][2]+.025]],METAL);
    }
    m.panel(TEAM,[[side*.46,.181,-.028],[side*.63,.176,.114],[side*.558,.174,.101]]);
  }
}

function helicopter(m: Craft, slim: boolean) {
  const paint = slim ? '#3e514c' : '#697151';
  const w = slim ? .134 : .209;
  body(m,paint,[[-.566,.192,.064,.063],[-.348,.221,w,.18],[.09,.237,w,.201],[.317,.293,.079,.092],
    [.838,.384,.027,.038]]);
  canopy(m,slim ? -.293 : -.349,.32,w*.88,slim ? .162 : .117,slim ? .491 : .354);
  fin(m,0,.641,.358,.224,.19);
  for (const s of [-1,1]) {
    m.box(GLINT,s*w,.285,-.092,.016,.152,.185,GLASS);
    m.rod(DARK,[s*.165,.012,-.431],[s*.165,.012,.276],.017);
    for (const z of [-.265,.125]) m.rod(SILVER,[s*.165,.017,z],[s*.085,.129,z],.013);
    m.rod(TEAM,[s*w*.86,.363,-.036],[s*.083,.367,.278],.049,7,.04);
    m.box(TEAM,s*w,.188,-.012,.018,.039,.252);
    m.rod(SILVER,[s*(w+.01),.211,-.108],[s*(w+.01),.362,-.108],.009,4);
    m.rod(DARK,[s*(w+.012),.182,.068],[s*(w+.012),.182,.121],.009,4);
    // Tapered engine housings, cabin door frames and step rails.
    const x = s*w*.78;
    body(m,paint,[[-.102,.395,.041,.039],[.011,.404,.066,.071],[.228,.379,.056,.055]],x);
    m.rod(DARK,[x,.386,.216],[x,.392,.291],.049,8,.042,METAL);
    m.rod(SILVER,[x,.392,.28],[x,.392,.296],.044,8,.043,METAL);
    m.rod(DARK,[x,.392,.296],[x,.392,.298],.033,8);
    for (const z of [-.184,.005]) m.box(DARK,s*(w+.011),.261,z,.016,.246,.013,METAL);
    m.rod(DARK,[s*.165,.012,-.425],[s*.165,.056,-.482],.016);
    m.rod(SILVER,[s*w,.139,-.18],[s*w,.139,.08],.009);
    m.box(TEAM,s*.064,.359,.595,.173,.133,.022,METAL);
  }
  m.rod(SILVER,[0,.414,.803],[.055,.414,.803],.021,7,.025,METAL);
  m.rod(DARK,[0,.389,0],[0,.537,0],.034,8,.026,METAL);
  m.rod(SILVER,[0,.516,0],[0,.556,0],.064,9,.042,METAL);
  m.motion = [4,0,0,0];
  const blades = slim ? 4 : 3;
  for (let i = 0; i < blades; i++) {
    const a = i * Math.PI * 2 / blades;
    const p = (r: number, d: number): Point => [Math.cos(a)*r - Math.sin(a)*d,.531,Math.sin(a)*r + Math.cos(a)*d];
    m.rod(SILVER,p(.026,0),p(.135,0),.017,5,.012,METAL);
    m.panel(DARK,[p(.02,-.021),p(.694,-.019),p(.694,.051),p(.02,.014)],METAL);
    m.panel(OCHRE,[p(.694,-.019),p(.735,-.014),p(.735,.049),p(.694,.051)]);
  }
  m.motion = [5,.414,.803,0];
  for (const s of [-1,1]) {
    m.panel(SILVER,[[.052,.414,.781],[.052,.414+s*.129,.789],[.052,.414+s*.129,.818],[.052,.414,.821]],METAL);
  }
}

/** Airframes with individual cross-sections, period livery, glazing and moving blades. */
export function aircraftGeometry(kind: E) {
  const m = new Craft();
  if (kind === E.StealthBomber) flyingWing(m);
  else if (kind === E.Gunship || kind === E.AttackHelicopter) helicopter(m,kind === E.AttackHelicopter);
  else plane(m,kind);
  if (kind !== E.Gunship && kind !== E.AttackHelicopter) wheels(m, kind);
  return m.geometry();
}

/** Pack landed silhouettes into the marked apron in front of each hangar.
 * Simulation bays repeat on busy bases. Only visual offsets and scale change here. */
export function arrangeAprons(bases: RenderEnt[], parked: RenderEnt[]) {
  for (const base of bases) (base.bays ??= new Set<number>()).clear();
  for (const plane of parked) {
    const previous = plane.apron;
    plane.apron = undefined;
    let best = Infinity;
    for (const base of bases) {
      if (plane.owner !== base.owner) continue;
      const dx = plane.x - base.x, dz = plane.z - base.z;
      if (Math.abs(dx) > 1.5 || Math.abs(dz) > 1.5) continue;
      const cost = dx * dx + dz * dz;
      if (cost < best) { best = cost; plane.apron = base; }
    }
    const base = plane.apron;
    if (!base || previous !== base || plane.bay === undefined || base.bays!.has(plane.bay)) plane.bay = undefined;
    else base.bays!.add(plane.bay);
  }
  // Retain occupied spots on departure and reuse holes before enlarging the grid.
  for (const plane of parked) {
    const base = plane.apron;
    if (!base || plane.bay !== undefined) continue;
    let i = 0;
    while (base.bays!.has(i)) i++;
    plane.bay = i;
    base.bays!.add(i);
  }
  for (const base of bases) {
    const count = base.bays!.size;
    base.parkCount = count ? Math.max(base.parkCount ?? 0, count) : 0;
  }
  for (const plane of parked) {
    const base = plane.apron;
    if (!base) continue;
    const count = base.parkCount!, index = plane.bay!;
    const columns = Math.max(3, Math.ceil(Math.sqrt(count * 2.25)));
    const rows = Math.max(1, Math.ceil(count / columns));
    const width = 2.78 / columns, depth = .79 / rows;
    const row = Math.floor(index / columns);
    const inRow = Math.min(columns, count - columns * row);
    plane.parkX = base.x + (index % columns - (inRow - 1) / 2) * width;
    plane.parkZ = base.z + .84 - (row + .5) * depth;
    plane.parkScale = Math.min(width / 2.57, depth / 1.81);
  }
}
