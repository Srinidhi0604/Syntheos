// iCn3D opens two throwaway canvases only to test WebGL support, then removes them without freeing their contexts.
// Each leaked context counts against the browser's limit of about 16, so release them as soon as they exist.
// A canvas that was never attached to the page is such a probe; the real renderer canvas is already in the DOM.
(function(){
  if(location.search==='?browser-only'){
    const policy=document.createElement('meta');
    policy.httpEquiv='Content-Security-Policy';
    policy.content="connect-src blob: data:; form-action 'none'; object-src 'none'; img-src 'self' blob: data:";
    document.head.append(policy);
  }
  const original=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type){
    const gl=original.apply(this,arguments);
    if(gl&&/webgl/.test(type)&&!this.isConnected)gl.getExtension('WEBGL_lose_context')?.loseContext();
    return gl;
  };
})();
