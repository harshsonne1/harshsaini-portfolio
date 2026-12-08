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
          float rimF = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), ${power.toFixed(1)});
          totalEmissiveRadiance += uRimColor * rimF * uRimStrength;
        }`,
      );
  };
  mat.customProgramCacheKey = () => `rim-${color}-${strength}-${power}`;
  return mat;
}
