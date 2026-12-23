/**
 * Detects software WebGL renderers (SwiftShader, llvmpipe, WARP) using the GPU
 * renderer string so rendering cost (pixel ratio, antialiasing, shadows, frame
 * pacing) adapts smoothly without changing scene geometry, layout, or logic.
 */
export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

/**
 * On software WebGL, waits for the GPU fence to finish before pausing 80ms so
 * the browser main thread and UI remain responsive.
 */
export function scheduleAfterDraw(
  gl: WebGL2RenderingContext | WebGLRenderingContext | null,
  cb: () => void,
  setTimer: (id: number) => void
): void {
  if (!gl || typeof (gl as WebGL2RenderingContext).fenceSync !== 'function') {
    setTimer(window.setTimeout(cb, 80));
    return;
  }
  const gl2 = gl as WebGL2RenderingContext;
  const sync = gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl2.flush();
  const poll = () => {
    const state = sync ? gl2.getSyncParameter(sync, gl2.SYNC_STATUS) : gl2.SIGNALED;
    if (state === gl2.UNSIGNALED) {
      setTimer(window.setTimeout(poll, 5));
    } else {
      if (sync) gl2.deleteSync(sync);
      setTimer(window.setTimeout(cb, 80));
    }
  };
  setTimer(window.setTimeout(poll, 5));
}
