(() => {
  const gatewayUrl = 'https://founder-os-gateway.dmoseley1024.workers.dev/';
  const statusNode = document.querySelector('[data-system-status]');

  async function checkGateway() {
    if (statusNode) statusNode.textContent = 'Checking gateway...';

    try {
      const response = await fetch(gatewayUrl, { method: 'GET', cache: 'no-store' });
      if (!response.ok) throw new Error(`Gateway returned ${response.status}`);
      if (statusNode) statusNode.textContent = 'Gateway online';
      return true;
    } catch (error) {
      console.error(error);
      /* A cross-origin (CORS) block throws exactly like a dead gateway,
         but the server may still be up: a no-cors fetch resolves
         (opaque) when the server answers and throws only when it is
         truly unreachable. Only declare 'Gateway unavailable' — which
         disables workspace opening — on the second failure, so a
         CORS-blocked origin (e.g. Playwright CI at
         http://127.0.0.1:4173) does not disable opening a gateway that
         is actually up. The real-down path is unchanged: both fetches
         fail, the node reads 'Gateway unavailable', the banner shows
         and open buttons stay disabled with the retry action. */
      try {
        await fetch(gatewayUrl, { method: 'GET', mode: 'no-cors', cache: 'no-store' });
        if (statusNode) statusNode.textContent = 'Gateway reachable';
        return true;
      } catch (reachabilityError) {
        console.error(reachabilityError);
        if (statusNode) statusNode.textContent = 'Gateway unavailable';
        return false;
      }
    }
  }

  window.NNOSGatewayStatus = { refresh: checkGateway };
  checkGateway();
})();
