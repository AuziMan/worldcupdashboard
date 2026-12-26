"""One shared HTTP session for every provider.

`requests.get()` opens a new TLS connection per call, and that handshake was
most of the CPU a refresh used: reusing connections cut it by about half for
"today" slices and three quarters for "later" ones (measured locally). It
matters because Render's free tier has 0.1 CPU, shared with serving visitors.
"""

from http.cookiejar import DefaultCookiePolicy

import requests
from requests.adapters import HTTPAdapter

_session = requests.Session()
# Providers need no cookies, and the cookie jar is the part of a Session that
# threads would otherwise be mutating concurrently.
_session.cookies.set_policy(DefaultCookiePolicy(allowed_domains=[]))
_session.mount("https://", HTTPAdapter(pool_connections=10, pool_maxsize=20))


def get(url: str, **kwargs) -> requests.Response:
    try:
        return _session.get(url, **kwargs)
    except requests.exceptions.Timeout:
        raise
    except requests.exceptions.ConnectionError:
        # Usually a kept-alive connection the server closed just as it was
        # reused. One retry gets a new one. Timeouts are not retried: that
        # would double how long a hung upstream can hold things up.
        return _session.get(url, **kwargs)
