import { EntityKind as E } from '../data/entities';
import { Craft, CLOTH, GLASS, METAL, PLANK, Point, TEAM } from './craft';

const OAK = '#754326', TAR = '#382a24', PINE = '#be9060', BRASS = '#c69751', LINEN = '#e1cfab';
const STEEL = '#566471', PALE = '#9fadb3', DARK = '#323c43', WINDOW = '#163344';

function hull(m: Craft, length: number, beam: number, height: number, steel: boolean, raised: boolean) {
  const stations = [-1, -.86, -.56, -.18, .33, .68, .92, 1];
  const widths = [.032, .55, .90, 1, .99, .88, .66, .48];
  const finish = steel ? METAL : PLANK;
  const levels = [-.145, .01, height * .66, height * .82, height];
  const paint = steel ? ['#783f32', DARK, TEAM, STEEL] : [TAR, OAK, TEAM, TAR];
  for (const side of [-1, 1]) {
    const at = (i: number, k: number): Point => {
      const z = stations[i];
      const lift = Math.pow(Math.abs(z), 4) * (raised ? .16 : .065);
      const flare = k === 0 ? .59 : k === 1 ? .87 : 1;
      return [side * widths[i] * beam * flare / 2, levels[k] + (k > 1 ? lift * (k - 1) / 3 : 0), z * length / 2];
    };
    for (let i = 0; i < stations.length - 1; i++) {
      for (let k = 0; k < 4; k++) {
        m.panel(paint[k], [at(i,k), at(i+1,k), at(i+1,k+1), at(i,k+1)], finish);
      }
      const a = at(i,4), b = at(i+1,4);
      m.panel(steel ? '#73828a' : PINE, [a, b, [0,b[1],b[2]], [0,a[1],a[2]]], finish);
      m.rod(steel ? PALE : BRASS, a, b, .012, 4);
      if (raised && i > 0 && i < 6) {
        const c: Point = [a[0], a[1]+.078, a[2]];
        const d: Point = [b[0], b[1]+.078, b[2]];
        m.rod(TAR, a, c, .009, 4);
        m.rod(OAK, c, d, .009, 4);
      }
    }
    for (const i of [0, 7]) {
      const a = at(i,0), b = at(i,4);
      m.panel(steel ? STEEL : OAK, [a, b, [0,b[1],b[2]], [0,a[1],a[2]]], finish);
    }
  }
}

function pennant(m: Craft, y: number, z: number) {
  for (let i = 0; i < 4; i++) {
    const a = i * .067, b = a + .067;
    m.motion = [2, z, 0, 0];
    m.panel(TEAM, [[0,y,z+a],[0,y,z+b],[0,y-.122+b*.24,z+b],[0,y-.122+a*.24,z+a]], CLOTH);
  }
  m.motion = [0, 0, 0, 0];
}

// Stitched cloth curves between the yards. The shaded courses narrow towards the masthead.
function sail(m: Craft, z: number, top: number, w: number, h: number, stripe: boolean) {
  m.rod(TAR, [-w*.56,top,z-.032], [w*.56,top,z-.032], .016, 5);
  const point = (i: number, j: number): Point => {
    const x = i / 6 - .5, v = j / 5;
    return [w * x * (1 + .13 * v), top - h * v + x*x*.18*v, z - .035 - h * .3 * Math.sin(v * Math.PI) * (1 - x*x*1.7)];
  };
  for (let j = 0; j < 5; j++) for (let i = 0; i < 6; i++) {
    m.motion = [1, top, h, 0];
    const c = stripe && (i === 1 || i === 4) ? TEAM : j === 4 ? '#b99d70' : i % 2 ? LINEN : '#f3e4bf';
    m.panel(c, [point(i,j),point(i+1,j),point(i+1,j+1),point(i,j+1)], CLOTH);
  }
  m.motion = [0, 0, 0, 0];
}

function mast(m: Craft, deck: number, z: number, h: number, w: number, double: boolean, flag: boolean) {
  const y = deck + h;
  m.rod(OAK, [0,deck,z], [0,y,z], .029, 6, .013);
  for (const s of [-1, 1]) {
    m.rod(TAR, [s*w*.31,deck,z+.05], [0,y-.13,z], .006, 3);
    m.rod(TAR, [s*w*.52,y-.18,z-.032], [0,y-.05,z], .005, 3);
  }
  if (double) {
    sail(m, z, y-.16, w*.73, h*.23, false);
    sail(m, z, y-h*.40, w, h*.37, true);
    m.rod(TAR, [0,y-h*.36,z], [0,y-h*.32,z], .047, 7, .075);
  } else sail(m, z, y-.15, w, h*.57, true);
  if (flag) pennant(m, y, z);
}

function rigged(m: Craft, kind: E) {
  const frigate = kind === E.Frigate, deck = frigate ? .245 : .29;
  const len = frigate ? 2.24 : 2.05;
  hull(m, len, frigate ? .62 : .7, deck, false, true);
  m.box(OAK, 0,deck+.085,.708, .47,.2,.415, PLANK,.93);
  m.box(TAR, 0,deck+.198,.708, .488,.035,.445, PLANK);
  for (const s of [-1,1]) for (let i = 0; i < 4; i++) {
    m.box(BRASS, s*.229,deck+.11,.569+i*.09, .015,.083,.069);
    m.box(WINDOW, s*.24,deck+.11,.569+i*.09, .008,.058,.05, GLASS);
  }
  m.rod(OAK, [0,deck+.095,-len*.41],[0,deck+.31,-len*.65],.024,6,.012);
  m.rod(TAR, [0,deck+.31,-len*.65],[0,deck+1.18,-.49],.005,3);
  m.panel(LINEN, [[0,deck+.34,-len*.60],[0,deck+1.10,-.52],[0,deck+.42,-.62]], CLOTH);
  mast(m, deck, -.49, frigate ? 1.24 : 1.15, .74, true, false);
  mast(m, deck, .092, frigate ? 1.53 : 1.42, frigate ? .84 : .96, true, true);
  for (const s of [-1,1]) {
    // Shrouds run down to the rail, clear of the canvas.
    for (let i = 0; i < 3; i++) {
      m.rod(TAR,[0,deck+.965,.108],[s*(frigate ? .298 : .342),deck+.02,.155+i*.128],.005,3);
    }
    m.box(TAR,s*.202,deck+.057,-.188,.133,.12,.232,PLANK);
    m.box(PINE,s*.202,deck+.121,-.188,.14,.019,.23,PLANK);
  }
  if (frigate) mast(m, deck+.19, .668, .94, .555, false, false);
  else {
    m.box(OAK,0,deck+.292,.735,.422,.188,.314,PLANK,.93);
    m.box(BRASS,0,deck+.393,.735,.451,.031,.344);
    for (let i = -2; i <= 2; i++) m.box(WINDOW,i*.072,deck+.304,.895,.049,.094,.019,GLASS);
    m.rod(OAK, [0,deck+.185,.69],[0,deck+1.01,.69],.021);
    m.panel(LINEN, [[0,deck+.95,.69],[0,deck+.36,.69],[0,deck+.51,1.065]], CLOTH);
  }
}

function wooden(m: Craft, kind: E) {
  const boat = kind === E.FishingBoat, cargo = kind === E.Transport, tall = kind === E.WarGalley;
  const length = boat ? 1.13 : cargo ? 1.75 : tall ? 2.045 : 1.865;
  const beam = boat ? .39 : cargo ? .635 : tall ? .532 : .461;
  const deck = boat ? .14 : cargo ? .255 : .167;
  hull(m, length, beam, deck, false, tall || cargo);
  if (boat) {
    m.rod(TAR,[0,deck,-.12],[0,.95,-.12],.018,5,.011);
    m.rod(OAK,[0,.355,-.41],[0,.94,.24],.013);
    m.panel(LINEN, [[0,.39,-.35],[0,.9,.222],[0,.314,.171]], CLOTH);
    m.panel(TEAM, [[0,.39,-.35],[0,.314,.171],[0,.257,.171],[0,.326,-.35]]);
    for (const s of [-1,1]) {
      m.rod(OAK,[s*.091,deck,.29],[s*.091,deck+.13,.29],.066,8,.078);
      m.rod(TAR,[s*.091,deck+.077,.29],[s*.091,deck+.102,.29],.079,8);
      m.rod(TAR,[s*.142,deck,.013],[s*.261,deck+.314,.297],.011,4);
      m.rod(PINE,[s*.26,deck+.314,.296],[s*.233,.036,.352],.005,3);
    }
    m.box(TAR,0,deck+.03,-.234,.204,.06,.218,PLANK);
    return;
  }
  mast(m, deck, cargo ? -.256 : -.09, cargo ? 1.053 : tall ? 1.16 : .962, cargo ? .735 : .68, false, true);
  if (cargo) {
    for (let i = 0; i < 3; i++) for (const s of [-1,1]) {
      const z = .036 + i*.211;
      m.box(i % 2 ? PINE : OAK,s*.115,deck+.099,z,.207,.195,.198,PLANK);
      m.box(TAR,s*.115,deck+.099,z,.212,.2,.025);
    }
    return;
  }
  const count = tall ? 9 : 7;
  for (let i = 0; i < count; i++) for (const s of [-1,1]) {
    const z = .07 + (i - (count-1)/2) * .137;
    const x = beam * .47;
    m.box(OAK, s*.102,deck+.021,z,.2,.04,.063,PLANK);
    m.motion = [6,x,0,0];
    m.rod(PINE,[s*x*.73,deck+.072,z],[s*(x+.42),-.014,z+.114],.012,4);
    m.rod(TAR,[s*(x+.343),.02,z+.093],[s*(x+.47),-.03,z+.13],.021,4,.032);
    m.motion = [0,0,0,0];
  }
  m.rod(OAK,[0,deck+.052,length*.42],[0,deck+.423,length*.49],.044,6,.018);
  if (tall) m.box(TEAM,0,deck+.163,.626,.391,.069,.265,0,.86);
}

function steam(m: Craft, kind: E) {
  const early = kind === E.Ironclad, large = kind === E.Cruiser;
  const length = early ? 1.99 : large ? 2.5 : 2.29;
  const deck = early ? .163 : .202, beam = early ? .66 : large ? .581 : .498;
  hull(m, length, beam, deck, true, false);
  const paint = early ? '#454a4a' : large ? '#80929b' : '#677c87';
  m.box(paint,0,deck+.118,.017,beam*.79,.24,length*.49,METAL,early ? .62 : .91);
  m.box(TEAM,0,deck+.215,.017,beam*(early ? .56 : .76),.034,length*.45);
  const bridge = early ? .303 : large ? .471 : .383;
  const z = early ? -.26 : -.314;
  m.box(paint,0,deck+bridge-.124,z,.299,.211,.291,METAL,.82);
  m.box(WINDOW,0,deck+bridge-.012,z,.32,.063,.232,GLASS,.94);
  m.box(PALE,0,deck+bridge+.034,z,.346,.032,.25,METAL);
  for (let i = 0; i < (large || early ? 2 : 1); i++) {
    const x = early ? (i ? -.106 : .106) : 0;
    const at = early ? .161 : .036 + i*.26;
    const top = deck + (early ? .69 : .586);
    m.rod(early ? DARK : STEEL,[x,deck+.18,at],[x,top,at+.051],early ? .068 : .09,8,.076,METAL);
    m.rod(TEAM,[x,top-.084,at+.041],[x,top-.046,at+.046],.079,8);
    m.rod(DARK,[x,top-.035,at+.049],[x,top+.012,at+.052],.085,8);
  }
  const post = early ? .439 : -.155;
  for (const s of [-1,1]) {
    const x = s * beam * .453;
    m.rod(PALE,[x,deck+.084,-length*.269],[x,deck+.084,length*.281],.008,4);
    for (let i = -3; i <= 3; i++) m.rod(PALE,[x,deck-.007,i*.167],[x,deck+.085,i*.167],.008,4);
    if (!early) {
      m.box(PALE,s*.123,deck+bridge+.088,z,.024,.107,.039);
      m.rod(DARK,[s*.126,deck+bridge+.13,z],[0,deck+.754,post],.005,3);
    }
  }
  if (large) {
    m.box(STEEL,0,deck+.126,.571,.319,.275,.362,METAL,.85);
    m.box(WINDOW,0,deck+.259,.571,.301,.063,.317,GLASS);
    m.box(PALE,0,deck+.298,.571,.324,.029,.342,METAL);
  }
  m.rod(PALE,[0,deck+.19,post],[0,deck+.84,post],.018,5,.009);
  m.rod(DARK,[-.164,deck+.694,post],[.164,deck+.694,post],.012,4);
  pennant(m, deck+.843, post);
  for (const s of [-1,1]) {
    m.rod(PINE,[s*beam*.37,deck+.213,.193],[s*beam*.37,deck+.213,.484],.051,6,.046);
    for (let i = 0; i < 4; i++) m.box(WINDOW,s*beam*.383,deck+.137,-.34+i*.137,.025,.047,.069,GLASS);
  }
  for (const side of [-1,1]) {
    const h = early ? .042 : .086;
    m.box(paint,0,deck+h*.5,side*length*.318,beam*.51,h,.272,METAL,.83);
    m.box(large ? PALE : DARK,0,deck+h,side*length*.318,beam*.44,.019,.233,METAL);
  }
}

/** Original waterline silhouettes for the economy fleet and all seven ship ages. */
export function shipGeometry(kind: E) {
  const m = new Craft();
  if (kind === E.Galleon || kind === E.Frigate) rigged(m, kind);
  else if (kind === E.Ironclad || kind === E.Destroyer || kind === E.Cruiser) steam(m, kind);
  else wooden(m, kind);
  return m.geometry();
}
