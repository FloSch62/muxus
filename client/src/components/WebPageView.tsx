import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import IconButton from '@mui/material/IconButton';
import InputBase from '@mui/material/InputBase';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import CloseIcon from '@mui/icons-material/Close';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import LinkOffOutlinedIcon from '@mui/icons-material/LinkOffOutlined';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import type { WebPageBrowsers, WebPageSession, WebProfile } from '@muxus/shared';
import { useSavedHostProfiles } from '../api/queries.js';
import { useTabsStore, type SessionTab } from '../state/tabs.js';
import { leavesKeyboard } from '../tab-focus.js';
import { tabTitle } from '../tab-titles.js';
import {
  LOAD_ABORTED,
  loadFailureText,
  openWebPageInBrowser,
  prepareWebPage,
  RouteStopped,
  webAddress,
  webBrowserOffer,
  webPageKey,
  webTabsAvailable,
  type LoadFailure,
} from '../web-hosts.js';
import { registerWebPageView } from '../web-page-views.js';
import { normalizeWebUrl } from './host-editor/web-draft.js';
import { leavesWithWindow, useSelectOnFocus } from './useSelectOnFocus.js';

/** The part of Electron's `<webview>` element this view uses. */
interface PageElement extends HTMLElement {
  loadURL(url: string): Promise<void>;
  reload(): void;
  stop(): void;
  goBack(): void;
  goForward(): void;
  canGoBack(): boolean;
  canGoForward(): boolean;
  getWebContentsId(): number;
}

type Phase = 'idle' | 'routing' | 'ready' | 'failed';

/**
 * Hand the keyboard to a page. Chromium passes it from the app window to an
 * embedded page, but not from one embedded page to the next, and a click on
 * the window takes it back without moving the focus inside the window. In
 * both cases a plain `focus()` changes nothing and the keys go on to the
 * hidden page or to the window. Letting go and focusing again sends the
 * focus through the window, which makes it count.
 */
function giveKeyboard(element: PageElement): void {
  element.focus();
  element.blur();
  element.focus();
}

/**
 * A saved web page in a tab: a browser view of its own with back, forward,
 * reload and the address above it. The page runs apart from Muxus, in the
 * session of its host (see `web-pages.ts` in the desktop app), on the first
 * of the host's routes that works.
 */
export function WebPageView({
  tab,
  profile,
  active,
}: {
  tab: SessionTab;
  profile: WebProfile;
  active: boolean;
}) {
  const updateTab = useTabsStore((s) => s.update);
  const reconnectRequest = useTabsStore(
    (s) => s.tabs.find((candidate) => candidate.id === tab.id)?.reconnectRequest ?? 0,
  );
  const lastReconnectRequestRef = useRef(reconnectRequest);
  const desktop = webTabsAvailable();
  const [generation, setGeneration] = useState(tab.connectOnMount && desktop ? 1 : 0);
  const [phase, setPhase] = useState<Phase>(tab.connectOnMount && desktop ? 'routing' : 'idle');
  const [statusText, setStatusText] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [session, setSession] = useState<WebPageSession | null>(null);
  /** The view on screen. Its partition and first address are fixed when it is made. */
  const [shown, setShown] = useState<{ partition: string; url: string } | null>(null);
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState({ back: false, forward: false });
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);
  /** What is being typed in the address field; null shows the page's address. */
  const [typed, setTyped] = useState<string | null>(null);
  /** Something is being dragged over the window: the page must not swallow it. */
  const [shielded, setShielded] = useState(false);
  const [browsers, setBrowsers] = useState<WebPageBrowsers>();
  const viewRef = useRef<PageElement | null>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const selectAddress = useSelectOnFocus();
  const readyRef = useRef(false);
  const freshRef = useRef(false);
  const urlRef = useRef('');
  const activeRef = useRef(active);
  activeRef.current = active;
  const paneIdRef = useRef(tab.paneId);
  paneIdRef.current = tab.paneId;

  // A saved page opens with its current settings, which may be newer than the tab's copy.
  const { data: saved } = useSavedHostProfiles(!!profile.profileId);
  const current = useMemo<WebProfile>(() => {
    const entry = profile.profileId ? saved?.profiles.find((host) => host.id === profile.profileId) : undefined;
    return entry?.profile.kind === 'web' ? { ...entry.profile, profileId: entry.id } : profile;
  }, [saved, profile]);
  const currentRef = useRef(current);
  currentRef.current = current;
  const key = webPageKey(profile);
  const title = tabTitle(tab);
  const titleRef = useRef(title);
  titleRef.current = title;

  useEffect(() => {
    if (reconnectRequest === lastReconnectRequestRef.current) return;
    lastReconnectRequestRef.current = reconnectRequest;
    // Asked for from the tab: look for a route again, even if the last one seems alive.
    freshRef.current = true;
    setGeneration((value) => value + 1);
  }, [reconnectRequest]);

  useEffect(() => {
    if (generation === 0) return;
    const abort = new AbortController();
    const fresh = freshRef.current;
    freshRef.current = false;
    setPhase('routing');
    setStatusText(undefined);
    setFailure(undefined);
    updateTab(tab.id, { status: 'connecting', failureReason: undefined, disconnectReason: undefined });
    prepareWebPage(currentRef.current, {
      fresh,
      title: titleRef.current,
      signal: abort.signal,
      onStatus: (message) => {
        if (!abort.signal.aborted) setStatusText(message.split('\n')[0]);
      },
    }).then(
      (found) => {
        if (abort.signal.aborted) return;
        setSession(found);
        setShown((view) => view ?? { partition: found.partition, url: currentRef.current.url });
        setLoadFailure(null);
        setPhase('ready');
        updateTab(tab.id, { status: 'connected', failureReason: undefined, disconnectReason: undefined });
        // A page that was already up loads again on the route just found.
        const view = viewRef.current;
        if (view && readyRef.current) {
          void view.loadURL(urlRef.current || currentRef.current.url).catch(() => undefined);
        }
      },
      (err: unknown) => {
        if (abort.signal.aborted) return;
        const message =
          err instanceof RouteStopped
            ? 'Opening the page was cancelled.'
            : err instanceof Error
              ? err.message
              : String(err);
        setPhase('failed');
        setFailure(message);
        updateTab(tab.id, { status: 'closed', failureReason: message, disconnectReason: 'failed' });
      },
    );
    return () => abort.abort();
  }, [generation, tab.id, updateTab]);

  useEffect(() => {
    let live = true;
    void window.muxusDesktop?.webPageBrowsers?.(key).then((found) => {
      if (live) setBrowsers(found);
    });
    return () => {
      live = false;
    };
  }, [key]);

  const view = shown?.partition;
  useEffect(() => {
    const element = viewRef.current;
    if (!element || !view) return;
    let unregister: (() => void) | undefined;
    const syncHistory = () => {
      if (!readyRef.current) return;
      setHistory({ back: element.canGoBack(), forward: element.canGoForward() });
    };
    const listeners: Array<[string, (event: Event) => void]> = [
      [
        'dom-ready',
        () => {
          if (!readyRef.current) {
            readyRef.current = true;
            unregister = registerWebPageView(element.getWebContentsId(), {
              back: () => element.canGoBack() && element.goBack(),
              forward: () => element.canGoForward() && element.goForward(),
              reload: () => element.reload(),
              pressed: () => useTabsStore.getState().focusPane(paneIdRef.current),
            });
            if (activeRef.current) giveKeyboard(element);
          }
          syncHistory();
        },
      ],
      [
        'did-start-loading',
        () => {
          setLoading(true);
          setLoadFailure(null);
        },
      ],
      [
        'did-stop-loading',
        () => {
          setLoading(false);
          syncHistory();
        },
      ],
      [
        'did-navigate',
        (event) => {
          const next = (event as Event & { url: string }).url;
          urlRef.current = next;
          setUrl(next);
          syncHistory();
        },
      ],
      [
        'did-navigate-in-page',
        (event) => {
          const { isMainFrame, url: next } = event as Event & { isMainFrame: boolean; url: string };
          if (!isMainFrame) return;
          urlRef.current = next;
          setUrl(next);
          syncHistory();
        },
      ],
      [
        'did-fail-load',
        (event) => {
          const failed = event as Event & {
            errorCode: number;
            errorDescription: string;
            validatedURL: string;
            isMainFrame: boolean;
          };
          if (!failed.isMainFrame || failed.errorCode === LOAD_ABORTED) return;
          if (failed.validatedURL) {
            urlRef.current = failed.validatedURL;
            setUrl(failed.validatedURL);
          }
          setLoadFailure({
            code: failed.errorCode,
            description: failed.errorDescription,
            url: failed.validatedURL || urlRef.current,
          });
        },
      ],
      [
        'render-process-gone',
        () => setLoadFailure({ code: 0, description: 'The page stopped working.', url: urlRef.current }),
      ],
      // Reached with the keyboard; a click is reported by the view itself (`pressed`).
      ['focus', () => useTabsStore.getState().focusPane(paneIdRef.current)],
    ];
    for (const [name, listener] of listeners) element.addEventListener(name, listener);
    return () => {
      for (const [name, listener] of listeners) element.removeEventListener(name, listener);
      unregister?.();
      readyRef.current = false;
    };
  }, [view]);

  // The page takes the keyboard when its pane does, as a terminal would.
  useEffect(() => {
    if (!active || phase !== 'ready' || loadFailure || leavesKeyboard()) return;
    if (readyRef.current && viewRef.current) giveKeyboard(viewRef.current);
  }, [active, phase, loadFailure]);

  // A press on the window takes the keyboard from the page, at no certain moment and without
  // giving it to anything. The element around the page holds it then, so that a menu that
  // opens has something to give it back to, and passes it on to the page.
  useEffect(() => {
    if (!active) return;
    const hold = () => {
      if (document.activeElement === document.body) holderRef.current?.focus();
    };
    window.addEventListener('focus', hold);
    return () => window.removeEventListener('focus', hold);
  }, [active]);

  // A drag over a page would be the page's own: cover it while something is dragged.
  useEffect(() => {
    const cover = () => setShielded(true);
    // Only once the drop has been handled: the cover is what the drop lands on, and taking
    // it away while the event is still on its way would leave nothing to take the drop.
    let pending: ReturnType<typeof setTimeout> | undefined;
    const uncover = () => {
      clearTimeout(pending);
      pending = setTimeout(() => setShielded(false), 0);
    };
    const left = (event: DragEvent) => {
      if (event.relatedTarget === null) setShielded(false);
    };
    window.addEventListener('dragstart', cover, true);
    window.addEventListener('dragenter', cover, true);
    window.addEventListener('dragend', uncover, true);
    window.addEventListener('drop', uncover, true);
    window.addEventListener('dragleave', left, true);
    return () => {
      clearTimeout(pending);
      window.removeEventListener('dragstart', cover, true);
      window.removeEventListener('dragenter', cover, true);
      window.removeEventListener('dragend', uncover, true);
      window.removeEventListener('drop', uncover, true);
      window.removeEventListener('dragleave', left, true);
    };
  }, []);

  const open = useCallback(() => setGeneration((value) => value + 1), []);
  const usable = phase === 'ready' && !!shown;
  const navigate = (value: string) => {
    const target = normalizeWebUrl(value);
    const element = viewRef.current;
    if (!element || !readyRef.current || !webAddress(target)) return;
    setTyped(null);
    urlRef.current = target;
    setUrl(target);
    void element.loadURL(target).catch(() => undefined);
    giveKeyboard(element);
  };
  /** After a click on the toolbar the keyboard is the window's; the page gets it back. */
  const backToPage = () => {
    if (viewRef.current && readyRef.current && phase === 'ready' && !loadFailure) giveKeyboard(viewRef.current);
  };
  const openInBrowser = () => openWebPageInBrowser(current, title, urlRef.current || current.url);
  const offer = webBrowserOffer(current, browsers);
  const address = url || current.url;

  let notice: ReactNode = null;
  if (!desktop) {
    notice = (
      <Notice
        icon={<PublicOutlinedIcon sx={{ fontSize: 30 }} />}
        title={title}
        detail="Pages are shown in tabs in the Muxus desktop app. Here the page opens in your browser."
        action={
          <Button variant="contained" startIcon={<OpenInNewIcon />} onClick={openInBrowser}>
            Open in browser
          </Button>
        }
      />
    );
  } else if (phase === 'routing') {
    notice = (
      <Stack spacing={2} sx={{ alignItems: 'center', textAlign: 'center' }}>
        <Box sx={{ position: 'relative', display: 'inline-flex' }}>
          <CircularProgress size={56} thickness={2.5} />
          <PublicOutlinedIcon color="primary" sx={{ position: 'absolute', inset: 0, m: 'auto', fontSize: 24 }} />
        </Box>
        <Stack spacing={0.5} sx={{ alignItems: 'center' }}>
          <Typography variant="subtitle1">{title}</Typography>
          <Typography variant="body2" color="textSecondary" sx={{ maxWidth: 520 }}>
            {statusText ?? `Opening ${current.url} …`}
          </Typography>
        </Stack>
      </Stack>
    );
  } else if (phase === 'idle') {
    notice = (
      <Notice
        icon={<PublicOutlinedIcon sx={{ fontSize: 30 }} />}
        title={title}
        detail={current.url}
        action={
          <Button variant="contained" startIcon={<RefreshIcon />} onClick={open}>
            Open page
          </Button>
        }
      />
    );
  } else if (phase === 'failed') {
    notice = (
      <Notice
        failed
        icon={<LinkOffOutlinedIcon sx={{ fontSize: 30 }} />}
        title={title}
        detail={failure ?? 'The page could not be opened.'}
        action={
          <Button variant="contained" startIcon={<RefreshIcon />} onClick={open}>
            Try again
          </Button>
        }
      />
    );
  } else if (loadFailure) {
    notice = (
      <Notice
        failed
        icon={<LinkOffOutlinedIcon sx={{ fontSize: 30 }} />}
        title={loadFailureText(loadFailure, session?.gateway)}
        detail={loadFailure.description}
        action={
          <Stack direction="row" spacing={1}>
            <Button variant="contained" startIcon={<RefreshIcon />} onClick={open}>
              Try again
            </Button>
            {offer ? (
              <Button color="inherit" startIcon={<OpenInNewIcon />} onClick={openInBrowser}>
                {offer.label}
              </Button>
            ) : null}
          </Stack>
        }
      />
    );
  }

  return (
    <Box
      data-web-page={key}
      data-web-phase={loadFailure && phase === 'ready' ? 'load-failed' : phase}
      sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}
    >
      <Stack
        direction="row"
        useFlexGap
        // As in a browser, the buttons leave the keyboard with the page; only the address field takes it.
        onMouseDown={(event) => {
          if (!(event.target as HTMLElement).closest('input')) event.preventDefault();
        }}
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest('input')) backToPage();
        }}
        sx={{
          height: 36,
          flexShrink: 0,
          alignItems: 'center',
          gap: 0.25,
          px: 0.75,
          bgcolor: 'sidebar',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        <ToolButton label="Back" disabled={!usable || !history.back} onClick={() => viewRef.current?.goBack()}>
          <ArrowBackIcon sx={{ fontSize: 18 }} />
        </ToolButton>
        <ToolButton label="Forward" disabled={!usable || !history.forward} onClick={() => viewRef.current?.goForward()}>
          <ArrowForwardIcon sx={{ fontSize: 18 }} />
        </ToolButton>
        {loading && usable ? (
          <ToolButton label="Stop loading" onClick={() => viewRef.current?.stop()}>
            <CloseIcon sx={{ fontSize: 18 }} />
          </ToolButton>
        ) : (
          <ToolButton
            label="Reload"
            disabled={!usable}
            // A page that failed asks for its route again; one that is up just reloads.
            onClick={() => (loadFailure ? open() : viewRef.current?.reload())}
          >
            <RefreshIcon sx={{ fontSize: 18 }} />
          </ToolButton>
        )}
        <ToolButton label={`Go to ${current.url}`} disabled={!usable} onClick={() => navigate(current.url)}>
          <HomeOutlinedIcon sx={{ fontSize: 18 }} />
        </ToolButton>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            flex: 1,
            minWidth: 0,
            height: 26,
            mx: 0.5,
            px: 1,
            borderRadius: 1,
            bgcolor: 'background.default',
            border: 1,
            borderColor: 'divider',
            '&:focus-within': { borderColor: 'primary.main' },
          }}
        >
          <InputBase
            value={typed ?? address}
            disabled={!usable}
            onChange={(event) => setTyped(event.target.value)}
            onFocus={selectAddress.onFocus}
            onBlur={(event) => {
              selectAddress.onBlur(event);
              if (!leavesWithWindow(event)) setTyped(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                navigate(typed ?? address);
              } else if (event.key === 'Escape') {
                event.preventDefault();
                setTyped(null);
                backToPage();
              }
            }}
            inputProps={{ 'aria-label': 'Address', spellCheck: false }}
            sx={{ flex: 1, minWidth: 0, fontSize: 12.5, '& input': { p: 0, textOverflow: 'ellipsis' } }}
          />
          {session?.gateway ? (
            <Tooltip title={`Every request of this page goes through the SSH gateway ${session.gateway}.`}>
              <Typography
                noWrap
                data-web-route="gateway"
                sx={{ flexShrink: 0, maxWidth: '40%', fontSize: 11.5, color: 'text.secondary' }}
              >
                via {session.gateway}
              </Typography>
            </Tooltip>
          ) : null}
        </Box>
        {offer ? (
          <ToolButton label={offer.label} onClick={openInBrowser}>
            <OpenInNewIcon sx={{ fontSize: 17 }} />
          </ToolButton>
        ) : null}
      </Stack>
      <Box sx={{ height: 2, flexShrink: 0 }}>
        {loading && usable ? <LinearProgress sx={{ height: 2 }} /> : null}
      </Box>
      <Box
        ref={holderRef}
        tabIndex={-1}
        onFocus={(event) => {
          if (event.target !== event.currentTarget) return;
          requestAnimationFrame(() => {
            if (document.activeElement === holderRef.current) backToPage();
          });
        }}
        sx={{ flex: 1, minHeight: 0, position: 'relative', outline: 0 }}
      >
        {shown ? (
          <webview
            ref={(element: HTMLElement | null) => {
              viewRef.current = element as PageElement | null;
            }}
            src={shown.url}
            partition={shown.partition}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
          />
        ) : null}
        {shielded ? <Box sx={{ position: 'absolute', inset: 0, zIndex: 2 }} /> : null}
        {notice ? (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              display: 'grid',
              placeItems: 'center',
              px: 3,
              bgcolor: 'background.default',
            }}
          >
            {notice}
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}

function ToolButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const button = (
    <IconButton size="small" aria-label={label} disabled={disabled} onClick={onClick} sx={{ borderRadius: 1, p: 0.5 }}>
      {children}
    </IconButton>
  );
  // A disabled button fires no events, so a tooltip on it would never close.
  return disabled ? button : <Tooltip title={label}>{button}</Tooltip>;
}

function Notice({
  icon,
  title,
  detail,
  action,
  failed,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  action: ReactNode;
  failed?: boolean;
}) {
  return (
    <Stack spacing={2} sx={{ alignItems: 'center', textAlign: 'center' }}>
      <Box
        sx={{
          width: 64,
          height: 64,
          borderRadius: '50%',
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'action.hover',
          color: failed ? 'error.main' : 'text.secondary',
        }}
      >
        {icon}
      </Box>
      <Stack spacing={0.5} sx={{ alignItems: 'center' }}>
        <Typography variant="subtitle1" sx={{ maxWidth: 560, overflowWrap: 'anywhere' }}>
          {title}
        </Typography>
        <Typography variant="body2" color="textSecondary" sx={{ maxWidth: 560, overflowWrap: 'anywhere' }}>
          {detail}
        </Typography>
      </Stack>
      {action}
    </Stack>
  );
}
