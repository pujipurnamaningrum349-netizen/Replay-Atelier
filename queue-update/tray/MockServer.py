from http.server import BaseHTTPRequestHandler,HTTPServer
from pathlib import Path
import os, json, time
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def reply(self,data):
        body = json.dumps(data).encode()
        self.send_response(200)
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.path=="/api/app/runtime-state":
            self.server.probes=getattr(self.server,"probes",0)+1
            if self.server.probes==2:
                self.send_error(503)
                return
            self.reply(dict(instance_id=os.environ['CS2_INSIGHT_INSTANCE_ID'],data_dir=str(Path.cwd()/"local-data")))
        else: self.reply(dict(product="replay-atelier"))
    def do_POST(self):
        assert self.path=="/api/app/shutdown"
        assert self.server.probes>=3
        self.reply(dict(safe_to_exit=True))
        self.server.done=True

with HTTPServer(("127.0.0.1",28641),Handler) as server:
    server.done=False
    server.timeout=.4
    end=time.monotonic()+25
    while not server.done and time.monotonic()<end: server.handle_request()
