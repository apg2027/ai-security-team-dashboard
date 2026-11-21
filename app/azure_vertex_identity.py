"""Google executable credential source for staging's approved Azure identity.

Token output is consumed only by google-auth, never by the dashboard or logs.
"""
import json
import os
import sys
import urllib.parse
import urllib.request


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_metadata_open = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect()).open


def identity_token(environ, opener=_metadata_open):
    endpoint = environ.get('IDENTITY_ENDPOINT', '')
    parts = urllib.parse.urlsplit(endpoint)
    if parts.scheme != 'http' or parts.hostname not in {'127.0.0.1', 'localhost', '::1'}:
        raise ValueError('Managed identity endpoint must be local')
    required = ['IDENTITY_HEADER', 'AZURE_CLIENT_ID', 'HERMES_VERTEX_AZURE_RESOURCE']
    if not all(environ.get(key) for key in required):
        raise ValueError('Managed identity settings are missing')
    query = urllib.parse.parse_qsl(parts.query)
    query.extend([('resource', environ['HERMES_VERTEX_AZURE_RESOURCE']),
                  ('client_id', environ['AZURE_CLIENT_ID']), ('api-version', '2019-08-01')])
    url = urllib.parse.urlunsplit(parts._replace(query=urllib.parse.urlencode(query)))
    request = urllib.request.Request(url, headers={'X-IDENTITY-HEADER': environ['IDENTITY_HEADER']})
    with opener(request, timeout=10) as response:
        token = json.load(response)['access_token']
    if not isinstance(token, str) or not token:
        raise ValueError('Empty managed identity token')
    return {'version': 1, 'success': True,
            'token_type': 'urn:ietf:params:oauth:token-type:jwt', 'id_token': token}


def main():
    try:
        result = identity_token(os.environ)
    except (OSError, ValueError, KeyError):
        print(json.dumps({'version': 1, 'success': False, 'code': '503',
                          'message': 'Staging managed identity is unavailable'}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == '__main__':
    sys.exit(main())
