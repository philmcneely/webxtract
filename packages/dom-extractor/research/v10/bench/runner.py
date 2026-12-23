import sys, json, time, logging, signal, socket

logging.disable(logging.CRITICAL)


def offline(*args, **kwargs):
    raise RuntimeError("offline")


socket.socket.connect = offline
if sys.argv[1] == "traf":
    from trafilatura import bare_extraction
    from trafilatura.htmlprocessing import build_html_output

    def extract(url, html):
        a = bare_extraction(html, url=url, include_comments=False, with_metadata=True)
        if a:
            return [a.title, a.author, a.date, build_html_output(a), a.text]

else:
    from newspaper import Article

    def extract(url, html):
        a = Article(url, fetch_images=False, follow_meta_refresh=False)
        a.download(input_html=html, ignore_read_more=True)
        a.parse()
        return [
            a.title,
            a.authors,
            str(a.publish_date or "")[:10],
            a.article_html,
            a.text,
        ]


signal.signal(signal.SIGALRM, offline)
for line in sys.stdin:
    args = json.loads(line)
    signal.alarm(12)
    t = time.perf_counter()
    try:
        x = extract(*args)
    except Exception as e:
        print(type(e).__name__, str(e)[:100], file=sys.stderr)
        x = None
    ms = (time.perf_counter() - t) * 1000
    signal.alarm(0)
    print(json.dumps([ms, x], default=str), flush=True)
