(function () {
  'use strict';

  var PROFILE_KEY = 'founder-os-profile-v1';
  var DRAFT_KEY = 'founder-os-workspace-discovery-draft-v4';
  var refreshQueued = false;

  function one(selector, root) { return (root || document).querySelector(selector); }
  function all(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }
  function closest(target, selector) { return target && target.closest ? target.closest(selector) : null; }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
    });
  }
  function read(key) { try { return localStorage.getItem(key); } catch (error) { return null; } }
  function write(key, value) { try { localStorage.setItem(key, value); return true; } catch (error) { return false; } }
  function remove(key) { try { localStorage.removeItem(key); } catch (error) {} }
  function parse(value, fallback) { try { return JSON.parse(value); } catch (error) { return fallback; } }

  function profile() {
    var saved = parse(read(PROFILE_KEY) || '{}', {});
    return {
      name: saved && saved.name ? saved.name : 'Dewane',
      role: saved && saved.role ? saved.role : 'Founder',
      email: saved && saved.email ? saved.email : '',
      notifications: !saved || saved.notifications !== false
    };
  }

  function closeDialog(dialog) {
    if (!dialog) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else if (dialog.parentNode) dialog.parentNode.removeChild(dialog);
  }

  function showDialog(title, eyebrow, body, actions) {
    var existing = one('[data-founder-system-dialog]');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    var supportsDialog = typeof window.HTMLDialogElement !== 'undefined';
    var dialog = document.createElement(supportsDialog ? 'dialog' : 'div');
    dialog.className = supportsDialog ? 'founder-system-dialog' : 'founder-settings-overlay';
    dialog.setAttribute('data-founder-system-dialog', '');
    if (!supportsDialog) dialog.setAttribute('role', 'dialog');
    dialog.innerHTML = '<form><header><div><div class="eyebrow">' + esc(eyebrow) + '</div><h2>' + esc(title) + '</h2></div><button type="button" data-close-founder-dialog aria-label="Close dialog">×</button></header><div class="founder-system-dialog__body">' + body + '</div>' + (actions ? '<footer>' + actions + '</footer>' : '') + '</form>';
    document.body.appendChild(dialog);
    if (supportsDialog && typeof dialog.showModal === 'function') dialog.showModal();
    else document.body.classList.add('founder-dialog-open');
    var closeButton = one('[data-close-founder-dialog]', dialog);
    if (closeButton) closeButton.onclick = function () { closeDialog(dialog); document.body.classList.remove('founder-dialog-open'); };
    if (supportsDialog) dialog.addEventListener('close', function () { if (dialog.parentNode) dialog.parentNode.removeChild(dialog); });
    return dialog;
  }

  function renderAccountTag() {
    var crumb = one('.hero .crumb');
    if (!crumb || document.body.getAttribute('data-active-workspace') !== 'registry') return;
    var user = profile();
    var signature = user.name + '|' + user.role;
    if (crumb.getAttribute('data-account-signature') !== signature || !one('[data-open-founder-settings]', crumb)) {
      crumb.setAttribute('data-account-signature', signature);
      crumb.classList.add('founder-account-tag');
      crumb.innerHTML = '<button type="button" class="founder-account-button" data-open-founder-settings aria-label="Open Founder OS settings for ' + esc(user.name) + '"><span class="founder-account-tag__avatar" aria-hidden="true">' + esc(user.name.slice(0, 1).toUpperCase()) + '</span><span class="founder-account-tag__copy"><strong>Welcome back, ' + esc(user.name) + '</strong><small>' + esc(user.role) + ' account</small></span><span class="founder-account-tag__chevron" aria-hidden="true">›</span></button>';
    }
    var button = one('[data-open-founder-settings]', crumb);
    if (button && button.getAttribute('data-direct-settings-ready') !== '054') {
      button.setAttribute('data-direct-settings-ready', '054');
      button.onclick = function (event) { event.preventDefault(); openSettings(); };
    }
  }

  function openSettings() {
    var user = profile();
    var rawDraft = read(DRAFT_KEY);
    var hasDraft = Boolean(rawDraft);
    /* Damaged means the stored value is present but does not parse as JSON.
       A healthy draft parses; no draft means neither button shows. */
    var isDamaged = false;
    if (hasDraft) { try { JSON.parse(rawDraft); } catch (error) { isDamaged = true; } }
    var body = '<label>Display name<input name="name" value="' + esc(user.name) + '" maxlength="60"></label>' +
      '<label>Role<input name="role" value="' + esc(user.role) + '" maxlength="60"></label>' +
      '<label>Email<input name="email" type="email" value="' + esc(user.email) + '" placeholder="Optional"></label>' +
      '<label class="founder-setting-check"><input name="notifications" type="checkbox" ' + (user.notifications ? 'checked' : '') + '> Enable Founder OS notifications</label>' +
      '<p class="muted">These settings are stored on this device until account authentication is connected.</p>' +
      (isDamaged ? '<button type="button" data-remove-damaged-setup>Remove Damaged Saved Setup</button>' : (hasDraft ? '<button type="button" data-clear-saved-setup>Clear Saved Workspace Setup</button>' : ''));
    var dialog = showDialog('Account & Settings', 'Founder OS', body, '<button type="button" data-save-founder-settings class="generate">Save Settings</button>');
    var save = one('[data-save-founder-settings]', dialog);
    if (save) save.onclick = function () {
      var form = one('form', dialog);
      var data = new FormData(form);
      write(PROFILE_KEY, JSON.stringify({
        name: String(data.get('name') || 'Dewane').trim() || 'Dewane',
        role: String(data.get('role') || 'Founder').trim() || 'Founder',
        email: String(data.get('email') || '').trim(),
        notifications: data.get('notifications') === 'on'
      }));
      closeDialog(dialog);
      document.body.classList.remove('founder-dialog-open');
      var crumb = one('.hero .crumb');
      if (crumb) crumb.removeAttribute('data-account-signature');
      scheduleRefresh();
    };
    var clear = one('[data-clear-saved-setup]', dialog);
    if (clear) clear.onclick = function () {
      if (window.confirm('Remove the saved workspace setup from this device?')) {
        remove(DRAFT_KEY); closeDialog(dialog); document.body.classList.remove('founder-dialog-open');
      }
    };
    var damaged = one('[data-remove-damaged-setup]', dialog);
    if (damaged) damaged.onclick = function () {
      if (window.confirm('Remove the damaged saved workspace setup from this device?')) {
        remove(DRAFT_KEY); closeDialog(dialog); document.body.classList.remove('founder-dialog-open');
      }
    };
    return dialog;
  }

  function bindWorkspaceButtons() {
    all('[data-open-workspace]').forEach(function (button) {
      if (button.getAttribute('data-direct-workspace-ready') === '054') return;
      button.setAttribute('data-direct-workspace-ready', '054');
      button.onclick = function (event) {
        event.preventDefault();
        var workspaceId = button.getAttribute('data-open-workspace');
        var manager = window.NNOSNavigationManager;
        if (manager && typeof manager.openWorkspace === 'function' && workspaceId) {
          manager.openWorkspace(workspaceId, 'open-workspace-button');
        }
      };
    });
  }

  function updateProtectedApproval() {
    var checkbox = one('[data-workspace-confirm]');
    var createButton = one('[data-workspace-create-protected]');
    if (!checkbox || !createButton) return;
    createButton.disabled = !checkbox.checked;
    createButton.setAttribute('aria-disabled', checkbox.checked ? 'false' : 'true');
    var wrapper = closest(checkbox, '.workspace-confirmation');
    if (wrapper) wrapper.classList.toggle('is-confirmed', checkbox.checked);
  }

  /* Founder Home functionality: Health route, portfolio empty state,
     carousel step controller, gateway-unavailable protection. Gateway
     truth is the existing gateway-status.js probe, read through the
     [data-system-status] node it already maintains ('Gateway online' /
     'Gateway unavailable'). No second probe fetch is made here. */

  var GATEWAY_UNAVAILABLE_NODE_TEXT = 'Gateway unavailable';
  var registryRendered = false;
  var carouselIndex = 0;

  function isRegistryView() { return document.body.getAttribute('data-active-workspace') === 'registry'; }
  function portfolioShell() { return one('[data-launch-portfolio]'); }
  function portfolioGrid(shell) { return shell ? one('[data-workspace-registry-list]', shell) : one('[data-workspace-registry-list]'); }
  function portfolioCards() {
    var grid = portfolioGrid(portfolioShell());
    return grid ? all('.workspace-card', grid) : [];
  }
  function visiblePortfolioCards() {
    return portfolioCards().filter(function (card) { return !card.hidden; });
  }
  function gatewayUnavailable() {
    var node = one('[data-system-status]');
    return Boolean(node) && node.textContent.trim() === GATEWAY_UNAVAILABLE_NODE_TEXT;
  }
  function refreshOpenActions() {
    var availability = window.NNOSAvailability;
    if (availability && typeof availability.refreshWorkspaceOpenActions === 'function') availability.refreshWorkspaceOpenActions();
  }

  /* Health route (check 5): parity with founder-ux-002.js, which scrolls
     to the portfolio on Health. The Home controller owns this handler and
     renders its own Health control (renderHealthRow); the existing sidebar
     button in founder-ux-002.js is untouched, and both handlers scrolling
     to the same portfolio is a harmless no-op second scroll. */
  function scrollToPortfolio() {
    var portfolio = portfolioShell();
    if (!portfolio) return;
    portfolio.setAttribute('tabindex', '-1');
    if (portfolio.scrollIntoView) portfolio.scrollIntoView();
    if (portfolio.focus) { try { portfolio.focus({ preventScroll: true }); } catch (error) { portfolio.focus(); } }
  }

  function renderHealthRow() {
    if (!isRegistryView()) return;
    var shell = portfolioShell();
    if (!shell) return;
    var row = one('[data-home-health]', shell);
    if (!row) {
      row = document.createElement('div');
      row.className = 'founder-health-row';
      row.setAttribute('data-home-health', '');
      row.innerHTML = '<span><strong>Workspace Health</strong><small>Review the health of your workspaces in the portfolio below.</small></span><button type="button" data-launch-action="health" aria-label="View workspace health">View health</button>';
      var grid = portfolioGrid(shell);
      if (grid) shell.insertBefore(row, grid); else shell.appendChild(row);
    }
  }

  /* Portfolio empty state (check 6): shown only once the registry has
     rendered with zero workspace cards. The create action opens the
     existing creation wizard ([data-create-workspace]); the protected
     creation approval inside the wizard still gates the final create. */
  function renderEmptyState() {
    if (!isRegistryView()) return;
    var shell = portfolioShell();
    if (!shell) return;
    var grid = portfolioGrid(shell);
    var empty = one('[data-portfolio-empty]', shell);
    if (!empty) {
      empty = document.createElement('div');
      empty.className = 'founder-empty-state';
      empty.setAttribute('data-portfolio-empty', '');
      empty.innerHTML = '<strong>No workspaces yet</strong><p>Create your first workspace to get started.</p><button type="button" class="generate" data-home-empty-create>Create a workspace</button>';
      if (grid) shell.insertBefore(empty, grid); else shell.appendChild(empty);
      var create = one('[data-home-empty-create]', empty);
      if (create) create.onclick = function (event) {
        event.preventDefault();
        var trigger = one('[data-create-workspace]') || one('[data-launch-action="create"]');
        if (trigger) trigger.click();
      };
    }
    empty.hidden = !registryRendered || portfolioCards().length !== 0;
  }

  /* Carousel step controller (check 7): prev/next step the portfolio by
     moving focus to the previous/next visible workspace card's open
     button. With fewer than 2 visible cards the controls are hidden;
     at either end the control in that direction is disabled, never dead.
     Controls live on the portfolio shell, never inside workspace cards,
     and use their own class (not .workspace-carousel-controls, which is
     hidden by an !important rule in workspace-launch-center.css). */
  function focusPortfolioCard(card) {
    if (!card) return;
    var button = one('[data-open-workspace]', card);
    if (button) {
      button.focus();
      if (button.scrollIntoView) { try { button.scrollIntoView({ block: 'nearest' }); } catch (error) { button.scrollIntoView(); } }
    } else if (card.scrollIntoView) card.scrollIntoView();
  }

  function updateCarouselControls() {
    var controls = one('[data-home-carousel-controls]');
    if (!controls) return;
    var cards = visiblePortfolioCards();
    controls.hidden = cards.length < 2;
    if (carouselIndex < 0 || carouselIndex >= cards.length) carouselIndex = 0;
    var prev = one('[data-carousel-direction="prev"]', controls);
    var next = one('[data-carousel-direction="next"]', controls);
    if (prev) { prev.disabled = cards.length < 2 || carouselIndex <= 0; prev.setAttribute('aria-disabled', prev.disabled ? 'true' : 'false'); }
    if (next) { next.disabled = cards.length < 2 || carouselIndex >= cards.length - 1; next.setAttribute('aria-disabled', next.disabled ? 'true' : 'false'); }
  }

  function stepCarousel(direction) {
    var cards = visiblePortfolioCards();
    if (cards.length < 2) return;
    var active = document.activeElement;
    var current = -1;
    if (active) {
      var card = closest(active, '.workspace-card');
      if (card) current = cards.indexOf(card);
    }
    if (current === -1) current = carouselIndex;
    carouselIndex = Math.max(0, Math.min(cards.length - 1, current + direction));
    focusPortfolioCard(cards[carouselIndex]);
    updateCarouselControls();
  }

  function renderCarouselControls() {
    if (!isRegistryView()) return;
    var shell = portfolioShell();
    if (!shell) return;
    var grid = portfolioGrid(shell);
    if (!grid) return;
    var controls = one('[data-home-carousel-controls]', shell);
    if (!controls) {
      controls = document.createElement('div');
      controls.className = 'founder-carousel-controls';
      controls.setAttribute('data-home-carousel-controls', '');
      controls.innerHTML = '<button type="button" data-carousel-direction="prev" aria-label="Previous workspace">‹ Prev</button><button type="button" data-carousel-direction="next" aria-label="Next workspace">Next ›</button>';
      shell.appendChild(controls);
      var prev = one('[data-carousel-direction="prev"]', controls);
      var next = one('[data-carousel-direction="next"]', controls);
      if (prev) prev.onclick = function (event) { event.preventDefault(); stepCarousel(-1); };
      if (next) next.onclick = function (event) { event.preventDefault(); stepCarousel(1); };
    }
    updateCarouselControls();
  }

  /* Gateway-unavailable protection (check 8): the literal message is
     shown with a retry action while the gateway cannot be reached, and
     workspace-open actions are disabled in the same pass (see
     refreshWorkspaceOpenActions in interaction-availability.js). Retry
     re-runs the existing gateway-status.js probe; its result flows back
     through the [data-system-status] node and the MutationObserver below. */
  function retryGateway() {
    var status = window.NNOSGatewayStatus;
    if (status && typeof status.refresh === 'function') {
      var result = status.refresh();
      if (result && typeof result.then === 'function') result.then(function () { scheduleRefresh(); refreshOpenActions(); });
      else { scheduleRefresh(); refreshOpenActions(); }
    } else scheduleRefresh();
  }

  function renderGatewayBanner() {
    if (!isRegistryView()) return;
    var shell = portfolioShell();
    if (!shell) return;
    var banner = one('[data-home-gateway-banner]', shell);
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'founder-gateway-banner';
      banner.setAttribute('data-home-gateway-banner', '');
      banner.setAttribute('role', 'status');
      banner.innerHTML = '<strong>Founder OS Gateway is unavailable</strong><span>Workspace opening is paused until the gateway can be reached.</span><button type="button" data-gateway-retry>Retry</button>';
      var grid = portfolioGrid(shell);
      if (grid) shell.insertBefore(banner, grid); else shell.appendChild(banner);
      var retry = one('[data-gateway-retry]', banner);
      if (retry) retry.onclick = function (event) { event.preventDefault(); retryGateway(); };
    }
    banner.hidden = !gatewayUnavailable();
  }

  function watchGatewayStatus() {
    var node = one('[data-system-status]');
    if (!node || typeof MutationObserver === 'undefined') return;
    if (node.getAttribute('data-home-gateway-watched') === 'true') return;
    node.setAttribute('data-home-gateway-watched', 'true');
    var observer = new MutationObserver(function () { scheduleRefresh(); refreshOpenActions(); });
    observer.observe(node, { childList: true, characterData: true, subtree: true });
  }

  /* Carousel hiding on filter (live fix): the search/filter in
     founder-ux-002.js toggles card.hidden without dispatching any event
     the Home controller listens to, so updateCarouselControls() never
     re-ran after filtering and the controls stayed visible with 0-1
     visible cards. Watch the grid for hidden-attribute changes on cards
     and re-run the refresh. founder-ux-002.js stays untouched. */
  function watchPortfolioCards() {
    var grid = portfolioGrid(portfolioShell());
    if (!grid || typeof MutationObserver === 'undefined') return;
    if (grid.getAttribute('data-home-cards-watched') === 'true') return;
    grid.setAttribute('data-home-cards-watched', 'true');
    var observer = new MutationObserver(function () { scheduleRefresh(); });
    observer.observe(grid, { attributes: true, attributeFilter: ['hidden'], subtree: true, childList: true });
  }

  function refresh() { renderAccountTag(); bindWorkspaceButtons(); updateProtectedApproval(); renderHealthRow(); renderEmptyState(); renderCarouselControls(); renderGatewayBanner(); refreshOpenActions(); watchPortfolioCards(); }
  function scheduleRefresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    requestAnimationFrame(function () { refreshQueued = false; refresh(); });
  }

  document.addEventListener('change', function (event) {
    if (event.target && event.target.matches && event.target.matches('[data-workspace-confirm]')) updateProtectedApproval();
  }, true);
  document.addEventListener('click', function (event) {
    var action = closest(event.target, '[data-launch-action="health"]');
    if (!action) return;
    event.preventDefault();
    scrollToPortfolio();
  }, false);
  window.addEventListener('founder-os:workspace-registry-rendered', function () { registryRendered = true; });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      var dialog = one('[data-founder-system-dialog]');
      if (dialog) { closeDialog(dialog); document.body.classList.remove('founder-dialog-open'); }
    }
  }, false);

  ['founder-os:workspace-registry-rendered', 'founder-os:workspace-view-changed', 'founder-os:workspace-lifecycle-changed'].forEach(function (name) {
    window.addEventListener(name, scheduleRefresh);
  });
  window.addEventListener('storage', scheduleRefresh);

  window.NNOSFounderHome = { openSettings: openSettings, refresh: scheduleRefresh };
  watchGatewayStatus();
  scheduleRefresh();
})();