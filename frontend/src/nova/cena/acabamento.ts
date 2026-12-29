import * as T from 'three';
import { peca, giro, type XYZ } from './modelo';

// Grão e poros em frequências diferentes, assados em um único passe.
export function assar(renderer: T.WebGLRenderer, lado: number, tipo: 'grao' | 'madeira' | 'rocha' = 'grao') {
  const alvo = new T.WebGLRenderTarget(lado, lado, {
    depthBuffer: false, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
    wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    uniforms: { madeira: { value: tipo === 'madeira' }, rocha: { value: tipo === 'rocha' }, lado: { value: lado } },
    vertexShader: 'void main(){ gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `
      uniform bool madeira;
      uniform bool rocha;
      uniform float lado;
      float hash(vec2 p){
        vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
        a+=dot(a,a.yzx+33.33);
        return fract((a.x+a.y)*a.z);
      }
      float noise(vec2 p){
        vec2 i=floor(p),f=smoothstep(0.,1.,fract(p));
        return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
                   mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
      }
      void main(){
        vec2 p=gl_FragCoord.xy;
        float g=.72+.17*hash(p)+.08*noise(p*.21)+.05*noise(p*.036);
        g-=.26*smoothstep(.92,1.,noise(p*.56));
        if(madeira){
          vec2 q=p/lado;
          float curva=noise(q*vec2(4.,3.))+.19*noise(q*vec2(12.,7.));
          float veio=q.x*18.+curva*2.;
          g-=.13*pow(abs(sin(veio*3.14159)),9.);
          g-=.18*noise(vec2(veio*8.,q.y*4.));
        }
        if(rocha){
          vec2 q=p/lado;
          float massa=noise(q*5.)*.28+noise(q*17.)*.24+noise(q*43.)*.14;
          float poro=smoothstep(.74,.97,noise(q*119.));
          float areia=hash(p);
          g=.19+massa+.24*areia+.14*noise(q*201.);
          g*=1.-.9*poro-.45*step(.96,areia);
        }
        gl_FragColor=vec4(vec3(g),1.);
      }`,
  }));
  try { renderer.setRenderTarget(alvo); renderer.render(quad, new T.Camera()); }
  finally { renderer.setRenderTarget(null); quad.geometry.dispose(); quad.material.dispose(); }
  return alvo;
}

function oclusao() {
  const dados = new Uint8Array(64 * 64 * 4).fill(255);
  for (let i = 0; i < 4096; i++) {
    const r = Math.hypot((i % 64) - 31.5, Math.floor(i / 64) - 31.5) / 32;
    dados[i * 4 + 3] = Math.round(190 * Math.max(0, 1 - r * r) ** 3);
  }
  const tex = new T.DataTexture(dados, 64, 64);
  tex.magFilter = T.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function acabamentos(grao: T.Texture, madeira = grao, rocha = grao) {
  const fosco = (roughness: number, metalness = 0) => new T.MeshStandardMaterial({
    vertexColors: true, map: grao, roughnessMap: grao, roughness, metalness,
  });
  const sombra = oclusao();
  const materiais = {
    rocha: Object.assign(fosco(1), { map: rocha, bumpMap: rocha, bumpScale: .034 }),
    pedra: Object.assign(fosco(1), { bumpMap: grao, bumpScale: .018 }),
    madeira: Object.assign(fosco(.77), { map: madeira, roughnessMap: madeira, bumpMap: madeira, bumpScale: .009 }),
    tinta: fosco(.63),
    metal: fosco(.39, .76),
    luz: new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    contato: new T.MeshBasicMaterial({ vertexColors: true, map: sombra, transparent: true, depthWrite: false }),
  };
  return {
    ...materiais,
    apoiar(pai: T.Object3D, pos: XYZ, largura: number, fundo: number) {
      peca(pai, materiais.contato, '#1b0f09', new T.PlaneGeometry(largura, fundo), pos, [-giro, 0, 0]);
    },
    destruir() {
      sombra.dispose();
      Object.values(materiais).forEach(m => m.dispose());
    },
  };
}

export type Materiais = ReturnType<typeof acabamentos>;
