/** Fixed bridge program. Only its validated relay address is interpolated; the UI cannot supply code. */
const DRIVER = `async page => {
    const endpoint = __SUPER_CODE_BROWSER_ENDPOINT__, token = __SUPER_CODE_BROWSER_TOKEN__;
    const context = page.context();
    if (context.__superCodeLiveBrowser) await context.__superCodeLiveBrowser();
    const cdp = await context.newCDPSession(page);
    let active = true, pending, sending = false, lastFrame = 0, sequence = 0;
    const headers = { authorization: 'Bearer ' + token };
    const screencast = { format: 'jpeg', quality: 65, maxWidth: 1600, maxHeight: 1000, everyNthFrame: 1 };
    const close = async () => {
      if (!active) return;
      active = false;
      pending = undefined;
      page.off('close', close);
      delete context.__superCodeLiveBrowser;
      try { await post('/closed', {}); } catch {}
      try { await cdp.send('Page.stopScreencast'); } catch {}
      try { await cdp.detach(); } catch {}
    };
    context.__superCodeLiveBrowser = close;
    const post = async (path, data) => {
      const response = await page.request.post(endpoint + path, { headers, data, timeout: 10000 });
      try { if (!response.ok()) throw new Error('Browser bridge disconnected'); }
      finally { await response.dispose(); }
    };
    const flush = async () => {
      if (sending) return;
      sending = true;
      try {
        while (active && pending) {
          const wait = 80 - (Date.now() - lastFrame);
          // The provider evaluates this function with Playwright APIs; Node
          // timer globals are not available in its evaluation scope.
          if (wait > 0) await page.waitForTimeout(wait);
          if (!active || !pending) return;
          const frame = pending;
          pending = undefined;
          lastFrame = Date.now();
          await post('/frame', frame);
        }
      } catch { await close(); }
      finally { sending = false; }
    };
    cdp.on('Page.screencastFrame', event => {
      void cdp.send('Page.screencastFrameAck', { sessionId: event.sessionId }).catch(close);
      if (!active) return;
      // A static page may send no more events after navigation. Keep its last
      // frame while the rate limit or an in-flight post delays transmission.
      pending = { kind: 'frame', sequence: ++sequence, data: event.data,
        width: event.metadata.deviceWidth, height: event.metadata.deviceHeight, url: page.url() };
      void flush();
    });
    const select = async point => page.evaluate(({ x, y }) => {
      let element = document.elementFromPoint(x, y);
      while (element && element.shadowRoot) {
        const child = element.shadowRoot.elementFromPoint(x, y);
        if (!child || child === element) break;
        element = child;
      }
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const path = [];
      for (let current = element; current && path.length < 6; current = current.parentElement) {
        if (current.id) { path.unshift('#' + CSS.escape(current.id)); break; }
        if (current.hasAttribute('data-testid')) { path.unshift('[data-testid="' + CSS.escape(current.getAttribute('data-testid')) + '"]'); break; }
        const siblings = current.parentElement ? [...current.parentElement.children].filter(sibling => sibling.tagName === current.tagName) : [current];
        path.unshift(current.tagName.toLowerCase() + (siblings.length > 1 ? ':nth-of-type(' + (siblings.indexOf(current) + 1) + ')' : ''));
      }
      return { tag: element.tagName.toLowerCase(), text: (element.getAttribute('aria-label') || element.innerText || element.textContent || '').slice(0, 400),
        selector: path.join(' > ').slice(0, 1000), url: location.href,
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } };
    }, point);
    const execute = async command => {
      const { action } = command;
      if (['click', 'select', 'scroll'].includes(action)) {
        const viewport = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
        if (viewport.width !== command.viewport.width || viewport.height !== command.viewport.height) throw new Error('WORKBENCH_BROWSER_FRAME_CHANGED');
      }
      if (action === 'navigate') { await page.goto(command.url, { waitUntil: 'domcontentloaded', timeout: 20000 }); return {}; }
      if (action === 'back') { await page.goBack({ waitUntil: 'domcontentloaded', timeout: 20000 }); return {}; }
      if (action === 'forward') { await page.goForward({ waitUntil: 'domcontentloaded', timeout: 20000 }); return {}; }
      if (action === 'reload') { await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }); return {}; }
      if (action === 'click') { await page.mouse.click(command.x, command.y, { button: command.button }); return {}; }
      if (action === 'scroll') { await page.mouse.move(command.x, command.y); await page.mouse.wheel(command.deltaX, command.deltaY); return {}; }
      if (action === 'key') { await page.keyboard.press(command.key); return {}; }
      if (action === 'text') { await page.keyboard.insertText(command.text); return {}; }
      if (action === 'resize') {
        await cdp.send('Page.stopScreencast');
        await page.setViewportSize({ width: command.width, height: command.height });
        lastFrame = 0; pending = undefined;
        await cdp.send('Page.startScreencast', screencast); return {};
      }
      if (action === 'select') return { element: await select(command) };
      if (action === 'stop') { await close(); return {}; }
      throw new Error('Unsupported browser action');
    };
    const commands = async () => {
      try {
        while (active) {
          const response = await page.request.get(endpoint + '/command', { headers, timeout: 25000 });
          let command;
          try { if (!response.ok()) break; command = await response.json(); }
          finally { await response.dispose(); }
          if (!command) continue;
          try { await post('/result', { id: command.id, result: await execute(command) }); }
          catch (error) { await post('/result', { id: command.id, error: String(error.message || error).slice(0, 500) }); }
        }
      } catch {}
      finally { await close(); }
    };
    page.once('close', close);
    await cdp.send('Page.startScreencast', screencast);
    void commands();
    return { connected: true };
  }`

export function browserDriverCode(endpoint: string, token: string): string {
  return DRIVER.replace('__SUPER_CODE_BROWSER_ENDPOINT__', JSON.stringify(endpoint)).replace('__SUPER_CODE_BROWSER_TOKEN__', JSON.stringify(token))
}
