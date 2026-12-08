import * as THREE from "three";

/** Adds a fresnel rim light to a standard material: surfaces turning away from
 *  the camera pick up a coloured glow along their edges. This is what makes the
 *  palms, towers and the car read as lit from the sunset behind them. */
export function addRim(
  mat: THREE.MeshStandardMaterial,
  color: string,
  strength: number,
  power = 3,
) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: new THREE.Color(color) };
    shader.uniforms.uRimStrength = { value: strength };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;",
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          // the base is clamped to 0..1: a surface facing the camera head-on gives a dot product of
          // 1.0000001, and pow() of a negative number is NaN, which the bloom pass then spreads
          // across the screen as a big white block for a frame
          float rimF = pow(clamp(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 0.0, 1.0), ${power.toFixed(1)});
          totalEmissiveRadiance += uRimColor * rimF * uRimStrength;
        }`,
      );
  };
  mat.customProgramCacheKey = () => `rim-${color}-${strength}-${power}`;
  return mat;
}
