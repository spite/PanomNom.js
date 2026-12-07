// Shows an equirectangular image or canvas as a perspective view, for the landing page.
// yaw and pitch are in degrees; yaw 0 looks at the middle of the image, positive turns right.
export function createPanoView(canvas, { scale = 1 } = {}) {
  const gl = canvas.getContext("webgl2", { antialias: false });
  if (!gl) return null;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0, 1); }`));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float;
uniform sampler2D tex; uniform vec2 res; uniform float yaw, pitch, fov, lod, fade;
out vec4 color;
const float PI = 3.14159265;
void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * res) / (0.5 * res.y);
  vec3 d = normalize(vec3(p.x, p.y, -1.0 / tan(0.5 * fov)));
  float cp = cos(pitch), sp = sin(pitch);
  d = vec3(d.x, d.y * cp - d.z * sp, d.y * sp + d.z * cp);
  float cy = cos(yaw), sy = sin(yaw);
  d = vec3(d.x * cy - d.z * sy, d.y, d.x * sy + d.z * cy);
  vec2 uv = vec2(atan(d.x, -d.z) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI);
  // Explicit LOD: derivatives jump across the atan seam and would draw a line there.
  color = vec4(textureLod(tex, uv, lod).rgb * fade, 1.0);
}`));
  gl.linkProgram(prog);
  gl.useProgram(prog);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const u = Object.fromEntries(["res", "yaw", "pitch", "fov", "lod", "fade"].map((n) => [n, gl.getUniformLocation(prog, n)]));
  const rad = Math.PI / 180;
  let imageHeight = 0;

  return {
    // Takes an <img> or a canvas, such as a loader's.
    setImage(source) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.generateMipmap(gl.TEXTURE_2D);
      imageHeight = source.height;
    },
    draw({ yaw = 0, pitch = 0, fov = 75, fade = 1 }) {
      if (!imageHeight) return;
      const w = Math.max(1, Math.round(canvas.clientWidth * scale));
      const h = Math.max(1, Math.round(canvas.clientHeight * scale));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform2f(u.res, w, h);
      gl.uniform1f(u.yaw, yaw * rad);
      gl.uniform1f(u.pitch, pitch * rad);
      gl.uniform1f(u.fov, fov * rad);
      gl.uniform1f(u.fade, fade);
      // Texels per screen pixel at the centre of the view.
      const texelsPerPixel = (imageHeight / Math.PI) * ((2 * Math.tan((fov * rad) / 2)) / h);
      gl.uniform1f(u.lod, Math.max(0, Math.log2(texelsPerPixel)));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
