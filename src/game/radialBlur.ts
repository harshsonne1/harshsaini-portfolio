import { BlendFunction, Effect } from "postprocessing";
import { Uniform, Vector2 } from "three";

// A radial (zoom) blur for speed. The middle of the frame, where the car and the
// road ahead are, stays sharp; towards the edges every pixel is smeared along
// the line to the centre, so the world rushes past instead of having lines drawn
// over it. It ramps with speed and a little more under boost.

const frag = /* glsl */ `
uniform float uStrength;
uniform vec2 uCenter;
uniform float uAspect;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uStrength < 0.0005) {
    outputColor = inputColor;
    return;
  }
  vec2 d = uv - uCenter;
  d.x *= uAspect;
  float r = length(d);
  // nothing in the middle, rising smoothly towards the corners
  float amount = smoothstep(0.2, 0.9, r);
  amount *= amount;
  vec2 dir = (uCenter - uv) * uStrength * amount;
  vec4 sum = inputColor;
  float total = 1.0;
  for (int i = 1; i <= 10; i++) {
    float t = float(i) / 10.0;
    float wgt = 1.0 - t * 0.55;
    sum += texture2D(inputBuffer, uv + dir * t) * wgt;
    total += wgt;
  }
  outputColor = sum / total;
}
`;

export class RadialBlurEffect extends Effect {
  constructor() {
    super("RadialBlurEffect", frag, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map<string, Uniform>([
        ["uStrength", new Uniform(0)],
        ["uCenter", new Uniform(new Vector2(0.5, 0.58))],
        ["uAspect", new Uniform(1.7)],
      ]),
    });
  }
  set strength(v: number) {
    (this.uniforms.get("uStrength") as Uniform).value = v;
  }
  setAspect(a: number) {
    (this.uniforms.get("uAspect") as Uniform).value = a;
  }
}
