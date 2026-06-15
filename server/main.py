import os
import json
import logging
import random
import http.client
import requests
from pathlib import Path
from bs4 import BeautifulSoup
from fastapi import FastAPI, HTTPException, Body, Depends, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from typing import List, Optional, Dict, Any
from datetime import datetime
import uuid
import uvicorn
import base64
import secrets
from dotenv import load_dotenv

# Database Imports
from sqlalchemy import create_engine, Column, String, Integer, JSON, DateTime, desc, text, Boolean, inspect
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session

# Configure Logging
from collections import deque

class InMemoryLogHandler(logging.Handler):
    def __init__(self, maxlen=150):
        super().__init__()
        self.logs = deque(maxlen=maxlen)

    def emit(self, record):
        try:
            log_entry = {
                "timestamp": datetime.now().isoformat(),
                "level": record.levelname,
                "message": self.format(record),
                "name": record.name,
                "filename": record.filename,
                "lineno": record.lineno
            }
            self.logs.append(log_entry)
        except Exception:
            self.handleError(record)

log_handler = InMemoryLogHandler(150)
log_formatter = logging.Formatter('%(asctime)s - %(name)s - %(levelname)s - %(message)s')
log_handler.setFormatter(log_formatter)

# Add handler to root logger and our app logger
logging.getLogger().addHandler(log_handler)
logging.getLogger().setLevel(logging.INFO)

logger = logging.getLogger("SkylingSerp")
logger.addHandler(log_handler)

# Load Environment Variables
# Explicitly load .env from the server directory for local dev
env_path = Path(__file__).parent / ".env"
load_dotenv(dotenv_path=env_path)

SERPER_API_KEY = os.getenv("SERPER_API_KEY")
DATABASE_URL = os.getenv("DATABASE_URL")
APP_USERNAME = os.getenv("APP_USERNAME", "admin")
APP_PASSWORD = os.getenv("APP_PASSWORD", "password123")

# --- DATABASE SETUP ---
# If no DATABASE_URL is set (api not connected to db yet), utilize sqlite for local fallback or error?
# For better DX, let's use SQLite locally if no Postgres URL is provided, so it still works.
if not DATABASE_URL:
    logger.warning("DATABASE_URL not found, using local sqlite database for development.")
    DATABASE_URL = "sqlite:///./server/skylingserp.db"
    
# Fix for Railway/Heroku postgres:// vs postgresql://
if DATABASE_URL and DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False} if "sqlite" in DATABASE_URL else {})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

# --- DATABASE MODELS ---
class HistoryDB(Base):
    __tablename__ = "history"

    id = Column(String, primary_key=True, index=True)
    query = Column(String, index=True)
    gl = Column(String, default="es")
    hl = Column(String, default="es")
    date_display = Column(String) # The "07 enero 2026" string
    created_at = Column(DateTime, default=datetime.utcnow) # For sorting
    results = Column(JSON)
    raw_response = Column(JSON)
    is_hidden = Column(Boolean, default=False)

# Create tables
Base.metadata.create_all(bind=engine)

# Database migration: add gl, hl and is_hidden columns if they don't exist
try:
    inspector = inspect(engine)
    existing_columns = [c["name"] for c in inspector.get_columns("history")]
    
    for col, col_type in [("gl", "VARCHAR(10) DEFAULT 'es'"), ("hl", "VARCHAR(10) DEFAULT 'es'"), ("is_hidden", "BOOLEAN DEFAULT FALSE")]:
        if col not in existing_columns:
            try:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE history ADD COLUMN {col} {col_type}"))
                logger.info(f"Database migration: successfully added column '{col}' to 'history' table.")
            except Exception as e:
                logger.error(f"Failed to add column '{col}' to 'history' table during migration: {e}")
except Exception as e:
    logger.error(f"Failed to perform database migration: {e}")

# Dependency to get DB session
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

app = FastAPI()

@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    # Allow OPTIONS requests (CORS preflight) to always pass if needed, 
    # though usually browser handles auth on preflight differently. 
    # For strict security on a simple tool, we can block everything.
    
    if request.method == "OPTIONS":
        return await call_next(request)

    # Check Basic Auth
    auth_header = request.headers.get("Authorization")
    if not auth_header:
        return Response(
            status_code=401,
            headers={"WWW-Authenticate": "Basic realm='Restricted Area'"},
            content="Unauthorized"
        )

    try:
        scheme, credentials = auth_header.split()
        if scheme.lower() != 'basic':
            return Response(status_code=401, headers={"WWW-Authenticate": "Basic"}, content="Invalid Auth Scheme")
        
        decoded = base64.b64decode(credentials).decode("ascii")
        username, _, password = decoded.partition(":")
        
        # Secure comparison
        is_user_ok = secrets.compare_digest(username, APP_USERNAME)
        is_pass_ok = secrets.compare_digest(password, APP_PASSWORD)
        
        if not (is_user_ok and is_pass_ok):
            return Response(
                status_code=401,
                headers={"WWW-Authenticate": "Basic realm='Restricted Area'"},
                content="Invalid Credentials"
            )
            
    except Exception:
        return Response(status_code=401, headers={"WWW-Authenticate": "Basic"}, content="Auth Error")

    return await call_next(request)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Pydantic Models (Schemas)
class HistoryItem(BaseModel):
    id: str
    query: str
    date: str
    results: Optional[List[Dict[str, Any]]] = None

class RenameRequest(BaseModel):
    name: str

# User Agents
USER_AGENTS = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:89.0) Gecko/20100101 Firefox/89.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.1.1 Safari/605.1.15",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.0 Mobile/15E148 Safari/604.1"
]

@app.get("/api/history")
def get_history(db: Session = Depends(get_db)):
    # Get all history, ordered by created_at desc (excluding hidden child queries)
    items = db.query(HistoryDB).filter(HistoryDB.is_hidden != True).order_by(desc(HistoryDB.created_at)).all()
    # Map to JSON friendly format
    return [
        {
            "id": item.id,
            "query": item.query,
            "gl": getattr(item, "gl", "es") or "es",
            "hl": getattr(item, "hl", "es") or "es",
            "date": item.date_display,
            "results": item.results
        }
        for item in items
    ]

@app.post("/api/search")
def search_serp(request: Dict[str, str] = Body(...), db: Session = Depends(get_db)):
    query = request.get("q")
    gl = request.get("gl", "es") or "es"
    hl = request.get("hl", "es") or "es"
    
    if not query:
        raise HTTPException(status_code=400, detail="Query is required")
        
    # Split query by newlines to see if it is bulk
    queries = [k.strip() for k in query.split("\n") if k.strip()]
    if not queries:
         raise HTTPException(status_code=400, detail="No queries provided")
         
    from datetime import timedelta
    
    # Logic for Date string
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
    now = datetime.now()
    date_str = f"{now.day:02d} {meses[now.month-1]} {now.year}"

    # If it is a single keyword query
    if len(queries) == 1:
        single_query = queries[0]
        cache_entry = db.query(HistoryDB).filter(
            HistoryDB.query == single_query,
            HistoryDB.gl == gl,
            HistoryDB.hl == hl
        ).order_by(desc(HistoryDB.created_at)).first()
        
        if cache_entry:
            age = datetime.utcnow() - cache_entry.created_at
            if age < timedelta(days=30):
                logger.info(f"CACHE HIT for '{single_query}' [gl: {gl}, hl: {hl}]. Age: {age.days} days.")
                return {
                    "id": cache_entry.id,
                    "query": cache_entry.query,
                    "gl": cache_entry.gl,
                    "hl": cache_entry.hl,
                    "date": cache_entry.date_display,
                    "results": cache_entry.results,
                    "cached": True
                }
            else:
                logger.info(f"Cache expired for '{single_query}' [gl: {gl}, hl: {hl}]. Age: {age.days} days. Fetching from Serperdev.")
        else:
            logger.info(f"Cache miss for '{single_query}' [gl: {gl}, hl: {hl}]. Fetching from Serperdev.")
            
        final_results = []
        final_raw = {}
        
        if not SERPER_API_KEY:
            logger.warning("No API Key found. Using Mock Data.")
            final_results = [
                {
                    "title": f"Diseño web corporativo profesional - {single_query} (MOCK)",
                    "link": "https://mooremarketing.es/servicios/diseno-web-corporativo/",
                    "snippet": f"Diseñamos webs corporativas pensadas para empresas buscando {single_query}...",
                    "date": "16 dic 2025",
                    "position": 1
                },
                {
                    "title": f"Diseño de Sitios Web Corporativos - {single_query} (MOCK)",
                    "link": "https://smart-team.io",
                    "snippet": f"Creamos webs de alto rendimiento para {single_query}...",
                    "date": "17 dic 2025",
                    "position": 2
                }
            ]
            final_raw = {"mock": True}
        else:
            try:
                conn = http.client.HTTPSConnection("google.serper.dev")
                payload = json.dumps({
                    "q": single_query,
                    "gl": gl,
                    "hl": hl
                })
                headers = {
                    'X-API-KEY': SERPER_API_KEY,
                    'Content-Type': 'application/json'
                }
                conn.request("POST", "/search", payload, headers)
                res = conn.getresponse()
                status = res.status
                raw_body = res.read().decode("utf-8")
                
                logger.info(f"Serperdev API requested. Query: '{single_query}'. HTTP Status: {status}")
                
                if status != 200:
                    logger.error(f"Serperdev API Error (Status {status}): {raw_body}")
                    try:
                        error_json = json.loads(raw_body)
                        error_msg = error_json.get("message") or error_json.get("error") or raw_body
                    except Exception:
                        error_msg = raw_body
                    raise HTTPException(
                        status_code=status if status in [400, 401, 403, 429] else 500,
                        detail=f"Serperdev API Error: {error_msg}"
                    )
                
                response_data = json.loads(raw_body)
                final_results = response_data.get("organic", [])
                final_raw = response_data
                
            except HTTPException:
                raise
            except Exception as e:
                logger.error(f"Error in search: {e}")
                raise HTTPException(status_code=500, detail=str(e))
                
        new_id = str(uuid.uuid4())
        db_item = HistoryDB(
            id=new_id,
            query=single_query,
            gl=gl,
            hl=hl,
            date_display=date_str,
            results=final_results,
            raw_response=final_raw,
            is_hidden=False
        )
        db.add(db_item)
        db.commit()
        db.refresh(db_item)
        
        return {
            "id": db_item.id,
            "query": db_item.query,
            "gl": db_item.gl,
            "hl": db_item.hl,
            "date": db_item.date_display,
            "results": db_item.results
        }
        
    else:
        # Bulk Keyword Search!
        final_compiled = {}
        to_fetch = []
        
        # 1. Check Cache for each keyword
        for k in queries:
            cache_entry = db.query(HistoryDB).filter(
                HistoryDB.query == k,
                HistoryDB.gl == gl,
                HistoryDB.hl == hl
            ).order_by(desc(HistoryDB.created_at)).first()
            
            if cache_entry:
                age = datetime.utcnow() - cache_entry.created_at
                if age < timedelta(days=30):
                    logger.info(f"CACHE HIT for '{k}' during bulk run [gl: {gl}, hl: {hl}]. Age: {age.days} days.")
                    final_compiled[k] = cache_entry.results
                    continue
            
            logger.info(f"Cache miss for '{k}' during bulk run [gl: {gl}, hl: {hl}]. Adding to fetch list.")
            to_fetch.append(k)
            
        # 2. Fetch missing keywords from Serperdev (using batch request)
        if to_fetch:
            if not SERPER_API_KEY:
                logger.warning("No API Key found. Using Mock Data for bulk queries.")
                for k in to_fetch:
                    mock_res = [
                        {
                            "title": f"Diseño web corporativo profesional - {k} (MOCK)",
                            "link": "https://mooremarketing.es/servicios/diseno-web-corporativo/",
                            "snippet": f"Diseñamos webs corporativas pensadas para empresas buscando {k}...",
                            "date": "16 dic 2025",
                            "position": 1
                        },
                        {
                            "title": f"Diseño de Sitios Web Corporativos - {k} (MOCK)",
                            "link": "https://smart-team.io",
                            "snippet": f"Creamos webs de alto rendimiento para {k}...",
                            "date": "17 dic 2025",
                            "position": 2
                        }
                    ]
                    final_compiled[k] = mock_res
                    # Save individually as hidden
                    new_id_k = str(uuid.uuid4())
                    db_item_k = HistoryDB(
                        id=new_id_k,
                        query=k,
                        gl=gl,
                        hl=hl,
                        date_display=date_str,
                        results=mock_res,
                        raw_response={"mock": True},
                        is_hidden=True
                    )
                    db.add(db_item_k)
            else:
                try:
                    conn = http.client.HTTPSConnection("google.serper.dev")
                    # Send a JSON list of requests to fetch concurrently via Serper batch support
                    payload = json.dumps([{"q": k, "gl": gl, "hl": hl} for k in to_fetch])
                    headers = {
                        'X-API-KEY': SERPER_API_KEY,
                        'Content-Type': 'application/json'
                    }
                    conn.request("POST", "/search", payload, headers)
                    res = conn.getresponse()
                    status = res.status
                    raw_body = res.read().decode("utf-8")
                    
                    logger.info(f"Serperdev API batch request for {len(to_fetch)} queries. Status: {status}")
                    
                    if status != 200:
                        logger.error(f"Serperdev Batch API Error (Status {status}): {raw_body}")
                        raise HTTPException(status_code=status, detail=f"Serperdev Batch API Error: {raw_body}")
                        
                    response_list = json.loads(raw_body)
                    
                    if not isinstance(response_list, list):
                        # If for some reason Serper returns a dictionary instead of a list (e.g. error)
                        if isinstance(response_list, dict) and "message" in response_list:
                            raise HTTPException(status_code=400, detail=response_list["message"])
                        raise HTTPException(status_code=500, detail=f"Unexpected response format: {raw_body}")
                        
                    for idx, resp in enumerate(response_list):
                        k = to_fetch[idx]
                        organic_results = resp.get("organic", [])
                        final_compiled[k] = organic_results
                        
                        # Save k individually in database as a hidden cache entry
                        new_id_k = str(uuid.uuid4())
                        db_item_k = HistoryDB(
                            id=new_id_k,
                            query=k,
                            gl=gl,
                            hl=hl,
                            date_display=date_str,
                            results=organic_results,
                            raw_response=resp,
                            is_hidden=True
                        )
                        db.add(db_item_k)
                        
                except HTTPException:
                    raise
                except Exception as e:
                    logger.error(f"Error in batch search: {e}")
                    raise HTTPException(status_code=500, detail=str(e))
                    
        # 3. Save the main bulk history entry (visible)
        new_id = str(uuid.uuid4())
        query_display = ", ".join(queries)
        db_item = HistoryDB(
            id=new_id,
            query=query_display,
            gl=gl,
            hl=hl,
            date_display=date_str,
            results=final_compiled,
            raw_response={"bulk": True, "queries": queries},
            is_hidden=False
        )
        db.add(db_item)
        db.commit()
        db.refresh(db_item)
        
        return {
            "id": db_item.id,
            "query": db_item.query,
            "gl": db_item.gl,
            "hl": db_item.hl,
            "date": db_item.date_display,
            "results": db_item.results
        }

@app.delete("/api/history/{item_id}")
def delete_history_item(item_id: str, db: Session = Depends(get_db)):
    item = db.query(HistoryDB).filter(HistoryDB.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    
    db.delete(item)
    db.commit()
    return {"status": "success"}

@app.put("/api/history/{item_id}")
def update_history_item(item_id: str, body: RenameRequest, db: Session = Depends(get_db)):
    item = db.query(HistoryDB).filter(HistoryDB.id == item_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    
    item.query = body.name
    db.commit()
    return {"status": "success"}

@app.post("/api/scrape")
def scrape_headers(request: Dict[str, str] = Body(...)):
    url = request.get("url")
    if not url:
        raise HTTPException(status_code=400, detail="URL is required")
    
    headers_list = []
    
    try:
        user_agent = random.choice(USER_AGENTS)
        req_headers = {
            'User-Agent': user_agent,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Upgrade-Insecure-Requests': '1',
        }
        
        logger.info(f"Scraping {url} with UA: {user_agent}")
        response = requests.get(url, headers=req_headers, timeout=10)
        response.raise_for_status()
        
        soup = BeautifulSoup(response.content, 'lxml')
        
        for tag in soup.find_all(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']):
            headers_list.append({
                "tag": tag.name.upper(),
                "text": tag.get_text(strip=True),
                "indent": int(tag.name[1]) - 1 
            })
            
        return {"headers": headers_list}

    except Exception as e:
        logger.error(f"Error scraping {url}: {e}")
        return {"error": str(e), "headers": []}

@app.get("/api/logs")
def get_server_logs():
    return list(log_handler.logs)

@app.get("/api/diagnostics")
def get_diagnostics(db: Session = Depends(get_db)):
    # Check DB connection
    db_ok = False
    db_error = None
    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception as e:
        db_error = str(e)
    
    # Serper Key Status
    has_key = bool(SERPER_API_KEY)
    key_preview = ""
    if has_key:
        key_preview = SERPER_API_KEY[:4] + "..." + SERPER_API_KEY[-4:] if len(SERPER_API_KEY) > 8 else "***"
        
    return {
        "database": {
            "connected": db_ok,
            "url_type": "postgresql" if "postgres" in DATABASE_URL else ("sqlite" if "sqlite" in DATABASE_URL else "other"),
            "error": db_error
        },
        "serper": {
            "configured": has_key,
            "key_preview": key_preview
        },
        "environment": {
            "timestamp": datetime.now().isoformat()
        }
    }

@app.post("/api/diagnostics/test-serper")
def test_serper_api(request: Dict[str, str] = Body(...)):
    test_query = request.get("q", "test")
    if not SERPER_API_KEY:
        return {
            "success": False,
            "message": "No SERPER_API_KEY environment variable configured.",
            "status_code": None,
            "raw_response": None
        }
        
    try:
        conn = http.client.HTTPSConnection("google.serper.dev")
        payload = json.dumps({
            "q": test_query,
            "gl": "es",
            "hl": "es",
            "num": 1
        })
        headers = {
            'X-API-KEY': SERPER_API_KEY,
            'Content-Type': 'application/json'
        }
        conn.request("POST", "/search", payload, headers)
        res = conn.getresponse()
        status = res.status
        response_headers = {k: v for k, v in res.getheaders()}
        body = res.read().decode("utf-8")
        
        try:
            body_parsed = json.loads(body)
        except Exception:
            body_parsed = body
            
        return {
            "success": (status == 200),
            "status_code": status,
            "headers": response_headers,
            "response": body_parsed,
            "request_payload": {
                "url": "https://google.serper.dev/search",
                "headers": {
                    "X-API-KEY": SERPER_API_KEY[:4] + "..." + SERPER_API_KEY[-4:] if len(SERPER_API_KEY) > 8 else "***",
                    "Content-Type": "application/json"
                },
                "body": {
                    "q": test_query,
                    "gl": "es",
                    "hl": "es",
                    "num": 1
                }
            }
        }
    except Exception as e:
        logger.error(f"Diagnostics test-serper failed: {e}")
        return {
            "success": False,
            "error": str(e)
        }

app.mount("/", StaticFiles(directory="client", html=True), name="static")

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
