export type TransitionDir = 'page' | 'wizard-next' | 'wizard-prev' | 'none';

const EASE_OUT_EXPO = 'cubic-bezier(0.22, 1, 0.36, 1)';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

let idleHooksBound = false;
let offscreenObserver: IntersectionObserver | null = null;

function syncIdleClass() {
  const isIdle = document.hidden || !document.hasFocus();
  document.documentElement.classList.toggle('is-app-idle', isIdle);
}

export function setupIdleVisibilityPause(): void {
  if (idleHooksBound || typeof document === 'undefined') return;
  idleHooksBound = true;

  document.addEventListener('visibilitychange', syncIdleClass, { passive: true });
  window.addEventListener('blur', syncIdleClass, { passive: true });
  window.addEventListener('focus', syncIdleClass, { passive: true });
  syncIdleClass();

  if (typeof IntersectionObserver !== 'undefined') {
    offscreenObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          entry.target.classList.toggle('is-offscreen', !entry.isIntersecting);
        }
      },
      { threshold: 0.01 }
    );
  }
}

export function observeLoopingElements(root: HTMLElement): void {
  if (!offscreenObserver) return;
  offscreenObserver.disconnect();
  const loopEls = root.querySelectorAll<HTMLElement>('[data-loop-anim]');
  for (const el of loopEls) {
    offscreenObserver.observe(el);
  }
}

export function attachWillChangeLifecycle(root: HTMLElement): void {
  const animatedEls = root.querySelectorAll<HTMLElement>('[data-anim-stagger], .anim-enter-row');
  for (const el of animatedEls) {
    el.style.willChange = 'transform, opacity';
    el.addEventListener(
      'animationend',
      () => {
        el.style.willChange = 'auto';
      },
      { once: true }
    );
  }
}

export function runViewTransition(updateDom: () => void, dir: TransitionDir): void {
  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => { finished: Promise<void> };
  };

  if (prefersReducedMotion() || dir === 'none' || typeof doc.startViewTransition !== 'function') {
    delete document.documentElement.dataset.vtDir;
    updateDom();
    return;
  }

  document.documentElement.dataset.vtDir = dir;
  try {
    const vt = doc.startViewTransition(() => {
      updateDom();
    });
    void vt.finished.finally(() => {
      delete document.documentElement.dataset.vtDir;
    });
  } catch {
    delete document.documentElement.dataset.vtDir;
    updateDom();
  }
}

let prevSidebarIndex: number | null = null;

export function syncSidebarSlider(root: HTMLElement, activePage: string): void {
  const nav = root.querySelector<HTMLElement>('.nav-list');
  const pill = root.querySelector<HTMLElement>('.nav-active-pill');
  const activeBtn = root.querySelector<HTMLElement>(`.nav-item[data-page="${activePage}"]`);
  if (!nav || !pill || !activeBtn) return;

  const navButtons = Array.from(nav.querySelectorAll<HTMLElement>('.nav-item'));
  const nextIndex = navButtons.indexOf(activeBtn);
  const targetY = activeBtn.offsetTop;

  if (prefersReducedMotion() || prevSidebarIndex === null || prevSidebarIndex === nextIndex) {
    pill.style.transform = `translate3d(0, ${targetY}px, 0)`;
    pill.style.opacity = '1';
    prevSidebarIndex = nextIndex;
    return;
  }

  const prevBtn = navButtons[prevSidebarIndex];
  const fromY = prevBtn ? prevBtn.offsetTop : targetY;
  prevSidebarIndex = nextIndex;

  pill.style.opacity = '1';
  pill.style.willChange = 'transform';
  const anim = pill.animate(
    [
      { transform: `translate3d(0, ${fromY}px, 0)` },
      { transform: `translate3d(0, ${targetY}px, 0)` },
    ],
    {
      duration: 250,
      easing: EASE_OUT_EXPO,
      fill: 'forwards',
    }
  );
  void anim.finished.finally(() => {
    pill.style.transform = `translate3d(0, ${targetY}px, 0)`;
    pill.style.willChange = 'auto';
  });
}

export function resetSidebarSliderCache(): void {
  prevSidebarIndex = null;
}

export function animateServerMorph(root: HTMLElement): void {
  if (prefersReducedMotion()) return;
  const btn = root.querySelector<HTMLElement>('[data-testid="hero-server-toggle"]');
  if (!btn) return;
  btn.style.willChange = 'transform, opacity';
  const anim = btn.animate(
    [
      { opacity: 0.6, transform: 'scale(0.94)' },
      { opacity: 1, transform: 'scale(1)' },
    ],
    { duration: 220, easing: EASE_OUT_EXPO }
  );
  void anim.finished.finally(() => {
    btn.style.willChange = 'auto';
  });
}

export function animatePocketCountUps(
  root: HTMLElement,
  prevCounts: Record<string, number>,
  nextCounts: Record<string, number>
): void {
  if (prefersReducedMotion()) return;
  for (const [cat, toVal] of Object.entries(nextCounts)) {
    const fromVal = prevCounts[cat] ?? 0;
    if (fromVal === toVal && toVal === 0) continue;
    if (fromVal === toVal) continue;

    const el = root.querySelector<HTMLElement>(`[data-pocket-count="${cat}"]`);
    if (!el) continue;

    const start = performance.now();
    const duration = 400;

    const tick = (now: number) => {
      const elapsed = Math.min(1, (now - start) / duration);
      // Cubic ease-out approximation
      const eased = 1 - Math.pow(1 - elapsed, 3);
      const current = Math.round(fromVal + (toVal - fromVal) * eased);
      el.textContent = `${current} file`;
      if (elapsed < 1) {
        requestAnimationFrame(tick);
      } else {
        el.textContent = `${toVal} file`;
      }
    };
    requestAnimationFrame(tick);
  }
}

export function triggerErrorShake(root: HTMLElement): void {
  if (prefersReducedMotion()) return;
  const banner = root.querySelector<HTMLElement>('.banner-error');
  if (!banner) return;
  banner.style.willChange = 'transform';
  const anim = banner.animate(
    [
      { transform: 'translate3d(0, 0, 0)' },
      { transform: 'translate3d(-7px, 0, 0)' },
      { transform: 'translate3d(6px, 0, 0)' },
      { transform: 'translate3d(-4px, 0, 0)' },
      { transform: 'translate3d(2px, 0, 0)' },
      { transform: 'translate3d(0, 0, 0)' },
    ],
    { duration: 300, easing: 'ease-out' }
  );
  void anim.finished.finally(() => {
    banner.style.willChange = 'auto';
  });
}

export function triggerConfettiBurst(anchorEl: HTMLElement | null): void {
  if (prefersReducedMotion() || !anchorEl) return;

  const rect = anchorEl.getBoundingClientRect();
  const originX = rect.left + rect.width * 0.5;
  const originY = rect.top + rect.height * 0.45;

  const layer = document.createElement('div');
  layer.className = 'confetti-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);

  const colors = ['#0B3D3B', '#115E59', '#14B8A6', '#5EEAD4', '#0F766E'];
  const particles: Promise<Animation>[] = [];

  for (let i = 0; i < 16; i += 1) {
    const dot = document.createElement('span');
    dot.className = 'confetti-dot';
    dot.style.backgroundColor = colors[i % colors.length];
    dot.style.transform = `translate3d(${originX}px, ${originY}px, 0)`;
    dot.style.willChange = 'transform, opacity';
    layer.appendChild(dot);

    const angle = (-Math.PI / 2) + ((i - 7.5) / 8) * 1.15 + (Math.random() - 0.5) * 0.25;
    const dist = 56 + Math.random() * 68;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist + 22;
    const rot = (Math.random() - 0.5) * 260;

    const anim = dot.animate(
      [
        { transform: `translate3d(${originX}px, ${originY}px, 0) scale(0.7) rotate(0deg)`, opacity: 1 },
        {
          transform: `translate3d(${originX + dx}px, ${originY + dy}px, 0) scale(1) rotate(${rot}deg)`,
          opacity: 0,
        },
      ],
      {
        duration: 680 + Math.round(Math.random() * 180),
        easing: EASE_OUT_EXPO,
        fill: 'forwards',
      }
    );
    particles.push(anim.finished);
  }

  void Promise.allSettled(particles).finally(() => {
    layer.remove();
  });
}
