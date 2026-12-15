---
icon: lucide/globe
---

# Web pages

Save a dashboard, device console or wiki as a **Web** host. In the desktop app,
click the host to open a tab or drag it beside a terminal. You can reach internal
sites through an SSH gateway. See [what works in the browser version](#in-the-browser-version-of-muxus).

## Adding a page

In **Sessions**, choose **+ → New host… → Web**. Fill in **Name** and **Address**.
Include `https://` for HTTPS. Without a scheme Muxus uses `http://`.
Choose **Save & connect** to save the page locally and open it.

## The page's tab

A page tab works like any other tab: split it beside a terminal, drag it into another
pane, pick it in **New tab**, or choose **Open in new window** in the host's menu. Clicking
a page that is already open brings its tab to the front.

Above the page is a small browser bar:

| Control | What it does |
| --- | --- |
| **Back**, **Forward** | Move through the pages you visited in this tab |
| **Reload** | Loads the page again. While a page loads, the button stops it |
| **Home** | Returns to the saved address |
| Address field | Shows where you are. Type an address and press ++enter++ to go there |
| **via** *gateway* | The SSH gateway this page goes through, when it uses one |
| **Open in** *browser* | Opens the page in a browser of your computer. See [below](#opening-a-page-in-your-browser) |

- Each saved page has its own cookie store. Its logins are kept between visits and are
  never shared with another page. Several tabs of the same page share them.
- A link that asks for a new window gets a separate window that belongs to the page. It
  closes with the page's last tab.
- A site whose certificate is not trusted, such as a device's self-signed one, asks before
  it continues. The answer holds while the page stays open.
- Pages are never given the camera, microphone, location or notifications.
- Closing a page tab asks nothing. Tabs you leave open come back when Muxus starts again.

## Keys inside a page

While you work in a page, the keys go to the page, as in a browser:

- Typing, ++ctrl+c++, ++ctrl+f++ and every other ++ctrl++ + letter belong to the page.
  The same holds for ++cmd++ on macOS.
- ++alt+left++ and ++alt+right++ go back and forward; on macOS it is
  ++cmd+bracket-left++ and ++cmd+bracket-right++. With panes side by side, ++alt++ and an
  arrow move to the pane on that side first, as everywhere in Muxus. **Back** and
  **Forward** in the browser bar always act on the page.
- ++f5++ or ++ctrl+r++ reloads, and ++ctrl+shift+r++ reloads without the cache. On macOS
  use ++cmd++.
- ++ctrl+w++ closes the page's tab, as in a browser. On macOS it is ++cmd+w++.

The shortcuts for tabs and panes still work from inside a page, such as
++ctrl+shift+t++ for a new tab, ++ctrl+page-down++ for the next tab and ++alt+1++ …
++alt+9++ for a numbered tab. A few do not, because pages use those keys for their text:

- shortcuts on ++ctrl++ + one letter, such as the quick launcher on ++ctrl+k++,
- shortcuts on ++ctrl+shift++ + an arrow key, such as splitting a pane, and
- ++ctrl+shift+z++, which is redo in a page.

Click outside the page first, or use the buttons on the tab strip.

## Through an SSH gateway (SOCKS5)

Under **Connection route → SSH gateway**, choose a host that uses the
[built-in SSH client](../reference/ssh-config.md#system-openssh).
When you open the page, Muxus connects to the gateway, starts a SOCKS5 proxy on a
free local port, and points the page at it. Every request goes through the gateway, name
lookups included, so:

- internal names and addresses that only the gateway can reach work,
- HTTPS stays end to end between the page and the site, with the real host name,
- links to other internal hosts open as well, and
- `localhost` means the gateway itself, for a page served only on its loopback interface.

The gateway connects the way an SSH tab would: its jump chain, keys, host-key checks and
password prompts all apply.

All tabs of a page share one proxy. It stops a few seconds after the page's last tab
closes, and it is listed in the forwarding panel while it runs. Closing an SSH tab to the
same gateway leaves it running.

### Fallback gateways

**Add fallback gateway** lists more SSH hosts to try, in order, when the one before cannot
be reached or refuses the login. The tab says which gateway it is trying, and the browser
bar shows the one that worked. A cancelled password prompt or a rejected host key stops
there instead of moving on.

<figure markdown="span">
  ![Web connection route with bastion as the SSH gateway and web-02 as a fallback](../assets/screenshots/web-editor-route.png#only-light){ .shadow }
  ![Web connection route with bastion as the SSH gateway and web-02 as a fallback](../assets/screenshots/web-editor-route-dark.png#only-dark){ .shadow }
  <figcaption>With direct access turned off, Muxus tries bastion first, then web-02.</figcaption>
</figure>

### Trying a direct connection first

Turn on **Try a direct connection first** for a page you can sometimes reach without a
gateway, for example in the office but not at home. Muxus then checks whether the address
answers from your computer and uses the gateways only when it does not.

!!! warning "Leave it off for addresses that are not unique"
    A private address such as `192.168.1.10` can belong to a different device on the
    network you happen to be on. With this option on, the page would open that device.

### When the route is lost

If the gateway drops, the page says that its route is no longer there. **Try again** looks
for a route again and reloads the page where you were. **Force reconnect** in the tab's
menu does the same from the top of the list.

## Opening a page in your browser

**Open in** *browser* in the browser bar and in the host's menu hands the page to a browser
of your computer. The button names the browser it will use.

| The page is reached | It opens in |
| --- | --- |
| directly | your default browser, like any link |
| through an SSH gateway | your default browser, if it is Chrome, Edge, Brave, Vivaldi, Chromium or Firefox. Otherwise the first of these that is installed |

A page behind a gateway needs a browser that accepts a proxy for one profile only. Muxus
starts that browser with the page's proxy and a profile of its own, kept for this page:

- Your own browser profile is not used. The page's logins there are separate from the
  ones in your normal browser window and from the ones in the Muxus tab.
- The proxy stops when you close that browser. Muxus closes the browsers it started when
  it quits, because their route ends with it.
- Safari cannot do this: it only knows the proxy of the whole system. With Safari as the
  default, the page opens in one of the browsers above.
- On Linux, a browser installed as a snap is skipped. It cannot read a profile kept in
  the Muxus data folder.

Without a browser that can take a proxy, the button is not shown for a page behind a
gateway. The page still opens in its tab.

### Always in the browser

Turn on **Open in the browser instead of a tab** in the page's editor, under **General**,
for a page you never want inside Muxus. It is off for a new page.

- Opening the page then starts the browser: from the sidebar, the quick launcher, a
  search or **New tab**. Its menu begins with **Open in** *browser*.
- The page still opens in Muxus when you give it a place: drag it into a pane, pick it
  for a pane you just added, or choose **Open in tab** or **Open in new window** in its
  menu.
- A page behind a gateway on a computer without a browser that can take a proxy opens in
  a tab, and Muxus says so.

## In the browser version of Muxus

The browser version (`pnpm start`) has no page tabs. A page without a gateway opens in a
new browser tab. A page with a gateway starts its SOCKS5 proxy and shows its address; set
it as your browser's SOCKS5 proxy (with remote DNS) to use it, and stop it in the
forwarding panel.
