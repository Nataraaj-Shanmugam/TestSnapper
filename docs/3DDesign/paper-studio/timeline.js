// One scroll timeline shared by the captions (app.js) and the scene (scene.js).
// p runs from 0 (top of the story) to 1 (its end). `go` is where beat navigation jumps to.
export const BEATS = [
  { id: 'hero',     from: 0.00, to: 0.05, go: 0.00 },
  { id: 'record',   from: 0.05, to: 0.20, go: 0.115 },
  { id: 'mask',     from: 0.20, to: 0.38, go: 0.36 },
  { id: 'evidence', from: 0.38, to: 0.49, go: 0.48 },
  { id: 'review',   from: 0.49, to: 0.67, go: 0.645 },
  { id: 'verdict',  from: 0.67, to: 0.84, go: 0.82 },
  { id: 'export',   from: 0.84, to: 1.01, go: 0.98 },
];

export const T = {
  userType: [0.06, 0.115], userFly: [0.12, 0.19],
  passType: [0.20, 0.255], passFly: [0.262, 0.35], maskBox: [0.335, 0.37], flash: [0.33, 0.345],
  clickFocus: [0.38, 0.40], clickFly: [0.40, 0.44], dash: 0.425,
  nav2Fly: [0.43, 0.465], shotFly: [0.45, 0.488],
  reviewPage: 0.495, rename: [0.52, 0.565], addCheck: [0.575, 0.598], drag: [0.605, 0.655],
  turn: [0.67, 0.70], header: [0.695, 0.725], chips: [0.725, 0.775], fail: [0.775, 0.81],
  fan: [0.845, 0.95],
};

export function beatAt(p) {
  for (let i = BEATS.length - 1; i >= 0; i--) if (p >= BEATS[i].from) return BEATS[i];
  return BEATS[0];
}
