import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from urllib.parse import quote

from curl_cffi import CurlMime, requests
from curl_cffi.const import CurlIpResolve, CurlOpt


PROFILES = {
    # This deliberately reproduces the exact combination that returned search
    # 200 on 2026-07-23. It is not internally coherent, but it is the known
    # success baseline and must be retested before changing variables.
    "recovered-success": {
        "impersonate": "chrome146",
        "user_agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/150.0.0.0 Safari/537.36"
        ),
        "client_hints": (
            '"Not;A=Brand";v="8", "Chromium";v="150", '
            '"Google Chrome";v="150"'
        ),
        "platform": '"Windows"',
    },
    # This was the final solver-only profile tested on 2026-07-23. The solver
    # reached mp_verify 200, but the final search was not rerun before the task
    # disappeared.
    "coherent-chrome146-macos": {
        "impersonate": "chrome146",
        "user_agent": (
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/146.0.0.0 Safari/537.36"
        ),
        "client_hints": (
            '"Chromium";v="146", "Not-A.Brand";v="24", '
            '"Google Chrome";v="146"'
        ),
        "platform": '"macOS"',
    },
}


def short_hash(value: bytes | str) -> str:
    if isinstance(value, str):
        value = value.encode()
    return hashlib.sha256(value).hexdigest()[:12]


def normalize_proxy(value: str) -> str | None:
    value = value.strip()
    if not value or value.lower() == "direct":
        return None
    return value


def browser_headers(
    profile: dict[str, str],
    fetch_site: str,
    fetch_mode: str,
    fetch_dest: str,
) -> dict[str, str]:
    return {
        "Connection": "keep-alive",
        "sec-ch-ua-platform": profile["platform"],
        "User-Agent": profile["user_agent"],
        "sec-ch-ua": profile["client_hints"],
        "sec-ch-ua-mobile": "?0",
        "Accept": "*/*",
        "Sec-Fetch-Site": fetch_site,
        "Sec-Fetch-Mode": fetch_mode,
        "Sec-Fetch-Dest": fetch_dest,
        "Accept-Encoding": "gzip, deflate, br, zstd",
        "Accept-Language": "en-US,en;q=0.9",
    }


def make_session(profile: dict[str, str], proxy: str | None):
    kwargs = {
        "impersonate": profile["impersonate"],
        # curl_cffi defaults trust_env=True. On Windows that can inherit the
        # user's system proxy even when no proxy= argument is supplied, which
        # would make the "direct" control silently use the proxy route.
        "trust_env": False,
        "curl_options": {CurlOpt.IPRESOLVE: CurlIpResolve.V4},
    }
    if proxy:
        kwargs["proxy"] = proxy
    return requests.Session(**kwargs)


def print_response(stage: str, response) -> None:
    print(
        f"{stage}_status={response.status_code} "
        f"{stage}_len={len(response.content)} "
        f"{stage}_sha256_12={short_hash(response.content)}"
    )


def probe_egress(profile: dict[str, str], proxy: str | None) -> str:
    probe_session = make_session(profile, proxy)
    response = probe_session.get("https://tls.peet.ws/api/all", timeout=30)
    response.raise_for_status()
    endpoint = str(response.json()["ip"]).strip()
    if endpoint.startswith("[") and "]:" in endpoint:
        ip = endpoint[1 : endpoint.rfind("]")]
    elif endpoint.count(":") == 1 and endpoint.rsplit(":", 1)[1].isdigit():
        ip = endpoint.rsplit(":", 1)[0]
    else:
        ip = endpoint
    route_id = short_hash(ip)
    print(
        f"egress_status={response.status_code} "
        f"egress_family={'v6' if ':' in ip else 'v4'} "
        f"route_id={route_id}"
    )
    return route_id


def load_solver(pytr_source: Path):
    if not (pytr_source / "pytr" / "awswaf" / "aws.py").is_file():
        raise RuntimeError(f"Invalid pytr source directory: {pytr_source}")
    sys.path.insert(0, str(pytr_source))
    from pytr.awswaf.aws import AwsWaf
    from pytr.awswaf.verify import CHALLENGE_SOLVERS

    return AwsWaf, CHALLENGE_SOLVERS


def solve_token(
    session,
    profile: dict[str, str],
    page_url: str,
    AwsWaf,
    challenge_solvers,
) -> tuple[str, str]:
    page_headers = browser_headers(profile, "none", "navigate", "document")
    page_headers.update(
        {
            "Accept": (
                "text/html,application/xhtml+xml,application/xml;q=0.9,"
                "image/avif,image/webp,image/apng,*/*;q=0.8,"
                "application/signed-exchange;v=b3;q=0.7"
            ),
            "Upgrade-Insecure-Requests": "1",
        }
    )
    page = session.get(page_url, headers=page_headers, timeout=30)
    print_response("page", page)
    page.raise_for_status()

    challenge_match = re.search(
        r'https://[^"\']+(?:edge\.sdk|token)\.awswaf\.com/'
        r'[^"\']+/challenge\.js',
        page.text,
    )
    ui_match = re.search(
        r'<meta[^>]+name=["\']s2-ui-version["\'][^>]+'
        r'content=["\']([^"\']+)',
        page.text,
        re.IGNORECASE,
    )
    if not challenge_match or not ui_match:
        raise RuntimeError(
            "Page metadata incomplete: "
            f"challenge={bool(challenge_match)} ui_version={bool(ui_match)}"
        )

    challenge_url = challenge_match.group(0)
    ui_version = ui_match.group(1)
    endpoint = challenge_url.removeprefix("https://").removesuffix(
        "/challenge.js"
    )

    cross_site_headers = browser_headers(
        profile, "cross-site", "cors", "empty"
    )
    challenge = session.get(
        challenge_url,
        headers=cross_site_headers,
        timeout=30,
    )
    print_response("challenge", challenge)
    challenge.raise_for_status()

    waf = AwsWaf(
        endpoint,
        "www.semanticscholar.org",
        challenge.text,
        user_agent=profile["user_agent"],
    )
    waf.session = session
    waf.session.headers.clear()
    waf.session.headers.update(cross_site_headers)

    inputs_response = session.get(
        f"https://{endpoint}/inputs?client=browser",
        headers=cross_site_headers,
        timeout=30,
    )
    print_response("inputs", inputs_response)
    inputs_response.raise_for_status()
    inputs = inputs_response.json()

    challenge_type = inputs["challenge_type"]
    solver = challenge_solvers.get(challenge_type)
    solver_name = getattr(solver, "__name__", "dynamic")
    print(
        f"challenge_type_len={len(challenge_type)} "
        f"challenge_type_prefix={challenge_type[:12]} "
        f"difficulty={inputs.get('difficulty')} solver={solver_name}"
    )

    payload = waf.build_payload(inputs)
    endpoint_name = waf._get_endpoint(challenge_type)
    if endpoint_name == "verify" and solver_name == "network_bandwidth":
        endpoint_name = "mp_verify"
    if endpoint_name != "mp_verify":
        raise RuntimeError(f"Unexpected endpoint type: {endpoint_name}")

    solution_field, metadata_field = waf._js_config["mp_field_names"]
    solution = payload.pop("solution")
    payload["solution"] = None
    multipart = CurlMime.from_list(
        [
            {"name": solution_field, "data": solution.encode()},
            {
                "name": metadata_field,
                "data": json.dumps(
                    payload, separators=(",", ":")
                ).encode(),
            },
        ]
    )
    try:
        verify_response = session.post(
            f"https://{endpoint}/{endpoint_name}",
            multipart=multipart,
            headers=cross_site_headers,
            timeout=30,
        )
    finally:
        multipart.close()

    print_response("verify", verify_response)
    verify_response.raise_for_status()
    token = verify_response.json()["token"]
    print(
        f"token_len={len(token)} token_sha256_12={short_hash(token)} "
        f"ui_version_len={len(ui_version)} "
        f"ui_version_sha256_12={short_hash(ui_version)}"
    )
    return token, ui_version


def search(
    session,
    profile: dict[str, str],
    page_url: str,
    query: str,
    token: str,
    ui_version: str,
):
    session.cookies.set(
        "aws-waf-token",
        token,
        domain=".semanticscholar.org",
        path="/",
    )
    payload = {
        "queryString": query,
        "page": 1,
        "pageSize": 10,
        "sort": "relevance",
        "authors": [],
        "coAuthors": [],
        "venues": [],
        "yearFilter": None,
        "requireViewablePdf": False,
        "fieldsOfStudy": [],
        "hydrateWithDdb": True,
        "includeTldrs": True,
        "performTitleMatch": True,
        "includeBadges": True,
        "getQuerySuggestions": False,
        "cues": [
            "CitedByLibraryPaperCue",
            "CitesYourPaperCue",
            "CitesLibraryPaperCue",
        ],
        "includePdfVisibility": True,
    }
    response = session.post(
        "https://www.semanticscholar.org/api/1/search",
        data=json.dumps(payload, separators=(",", ":")),
        headers={
            "Connection": "keep-alive",
            "sec-ch-ua-platform": profile["platform"],
            "Cache-Control": (
                "no-cache,no-store,must-revalidate,max-age=-1"
            ),
            "X-S2-UI-Version": ui_version,
            "sec-ch-ua": profile["client_hints"],
            "sec-ch-ua-mobile": "?0",
            "X-S2-Client": "webapp-browser",
            "User-Agent": profile["user_agent"],
            "Accept": "*/*",
            "Content-Type": "application/json",
            "Origin": "https://www.semanticscholar.org",
            "Sec-Fetch-Site": "same-origin",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Dest": "empty",
            "Referer": page_url,
            "Accept-Encoding": "gzip, deflate, br, zstd",
            "Accept-Language": "zh-CN,zh;q=0.9",
        },
        timeout=45,
    )

    decoded = None
    if "json" in response.headers.get("content-type", "").lower():
        decoded = response.json()
    result_count = (
        len(decoded.get("results", []))
        if isinstance(decoded, dict)
        else -1
    )
    has_stats = isinstance(decoded, dict) and "stats" in decoded
    print(
        f"search_status={response.status_code} "
        f"http_version={response.http_version} "
        f"search_len={len(response.content)} "
        f"search_sha256_12={short_hash(response.content)} "
        f"results={result_count} has_stats={has_stats}"
    )
    if response.status_code >= 400:
        error_detail = decoded if decoded is not None else response.text[:500]
        print(
            "search_error="
            + json.dumps(error_detail, ensure_ascii=False, separators=(",", ":"))
        )
    response.raise_for_status()
    if not isinstance(decoded, dict) or result_count < 0:
        raise RuntimeError("Search returned a non-JSON or invalid response")
    return response, decoded


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--proxy",
        default=os.environ.get(
            "S2_PROXY_URL", "http://127.0.0.1:7890"
        ),
    )
    parser.add_argument(
        "--header-profile",
        choices=sorted(PROFILES),
        default="recovered-success",
    )
    parser.add_argument(
        "--query",
        default="lipid nanoparticle mRNA delivery",
    )
    parser.add_argument(
        "--pytr-src",
        default=os.environ.get("S2_PYTR_SRC", ""),
    )
    args = parser.parse_args()

    if not args.pytr_src:
        raise RuntimeError(
            "Set S2_PYTR_SRC or pass --pytr-src with a pytr checkout"
        )

    proxy = normalize_proxy(args.proxy)
    profile = PROFILES[args.header_profile]
    page_url = (
        "https://www.semanticscholar.org/search?q="
        f"{quote(args.query)}&sort=relevance"
    )
    AwsWaf, challenge_solvers = load_solver(Path(args.pytr_src))

    print(
        f"profile={args.header_profile} "
        f"transport_profile={profile['impersonate']} "
        f"proxy_mode={'direct' if proxy is None else proxy.split(':', 1)[0]}"
    )
    route_id = probe_egress(profile, proxy)
    session = make_session(profile, proxy)
    token, ui_version = solve_token(
        session,
        profile,
        page_url,
        AwsWaf,
        challenge_solvers,
    )
    response, decoded = search(
        session,
        profile,
        page_url,
        args.query,
        token,
        ui_version,
    )
    print(
        json.dumps(
            {
                "profile": args.header_profile,
                "proxyMode": (
                    "direct" if proxy is None else proxy.split(":", 1)[0]
                ),
                "routeId": route_id,
                "status": response.status_code,
                "httpVersion": response.http_version,
                "results": len(decoded.get("results", [])),
                "hasStats": "stats" in decoded,
            },
            separators=(",", ":"),
        )
    )


if __name__ == "__main__":
    main()
