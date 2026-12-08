import * as THREE from "three";

/**
 * A guard against the white flashes.
 *
 * Flat-shaded surfaces work out their normal from the screen-space slope of the surface, and
 * for a triangle seen edge-on, or a sliver of one (the grass blades, the palm leaves), that
 * slope is zero, so normalize() of nothing gives NaN. A single NaN pixel then goes through the
 * bloom pass, which spreads it into a big hard-edged white block for a frame. That is the
 * flicker. Two small changes to three's own shader chunks, made once before anything is
 * compiled, close it for every material in the game:
 *   1. the flat normal falls back to "up" when there is no slope to measure;
 *   2. the final colour of every lit or unlit material is cleaned: NaN becomes black, and
 *      absurdly bright values are capped, so one bad pixel can never poison the glow.
 */
let done = false;
export function installShaderGuard() {
  if (done) return;
  done = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;

  const nb = C.normal_fragment_begin;
  const flat = "vec3 normal = normalize( cross( fdx, fdy ) );";
  if (nb && nb.includes(flat)) {
    C.normal_fragment_begin = nb.replace(
      flat,
      "vec3 normal = cross( fdx, fdy ); float nLen = length( normal ); normal = nLen > 1e-20 ? normal / nLen : vec3( 0.0, 1.0, 0.0 );",
    );
  }

  const of = C.opaque_fragment;
  const out = "gl_FragColor = vec4( outgoingLight, diffuseColor.a );";
  if (of && of.includes(out)) {
    C.opaque_fragment = of.replace(
      out,
      "outgoingLight = any( isnan( outgoingLight ) ) || any( isinf( outgoingLight ) ) ? vec3( 0.0 ) : min( outgoingLight, vec3( 48.0 ) ); gl_FragColor = vec4( outgoingLight, diffuseColor.a );",
    );
  }
}
installShaderGuard();
