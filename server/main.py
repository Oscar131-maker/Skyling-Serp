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
from sqlalchemy import create_engine, Column, String, Integer, JSON, DateTime, desc
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session

# Configure Logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("SkylingSerp")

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
    date_display = Column(String) # The "07 enero 2026" string
    created_at = Column(DateTime, default=datetime.utcnow) # For sorting
    results = Column(JSON)
    raw_response = Column(JSON)

# Create tables
Base.metadata.create_all(bind=engine)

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
    # Get all history, ordered by created_at desc
    items = db.query(HistoryDB).order_by(desc(HistoryDB.created_at)).all()
    # Map to JSON friendly format
    return [
        {
            "id": item.id,
            "query": item.query,
            "date": item.date_display,
            "results": item.results
        }
        for item in items
    ]

@app.post("/api/search")
def search_serp(request: Dict[str, str] = Body(...), db: Session = Depends(get_db)):
    query = request.get("q")
    if not query:
        raise HTTPException(status_code=400, detail="Query is required")
    
    # Logic for Date string
    meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]
    now = datetime.now()
    date_str = f"{now.day:02d} {meses[now.month-1]} {now.year}"
    
    final_results = []
    final_raw = {}

    # 1. search logic
    if not SERPER_API_KEY:
        logger.warning("No API Key found. Using Mock Data.")
        final_results = [
            {
                "title": "Diseño web corporativo profesional - Moore Marketing (MOCK)",
                "link": "https://mooremarketing.es/servicios/diseno-web-corporativo/",
                "snippet": "Diseñamos webs corporativas pensadas para empresas...",
                "date": "16 dic 2025",
                "position": 1
            },
            {
                "title": "Diseño de Sitios Web Corporativos B2B - Smart Team (MOCK)",
                "link": "https://smart-team.io",
                "snippet": "Creamos webs corporativas de alto rendimiento...",
                "date": "17 dic 2025",
                "position": 2
            }
        ]
        final_raw = {"mock": True}
    else:
        try:
            conn = http.client.HTTPSConnection("google.serper.dev")
            payload = json.dumps({
                "q": query,
                "gl": "es",
                "hl": "es",
                "tbs": "qdr:m"
            })
            headers = {
                'X-API-KEY': SERPER_API_KEY,
                'Content-Type': 'application/json'
            }
            conn.request("POST", "/search", payload, headers)
            res = conn.getresponse()
            data = res.read()
            response_data = json.loads(data.decode("utf-8"))
            final_results = response_data.get("organic", [])
            final_raw = response_data
            
        except Exception as e:
            logger.error(f"Error in search: {e}")
            raise HTTPException(status_code=500, detail=str(e))

    # 2. Save to DB
    new_id = str(uuid.uuid4())
    db_item = HistoryDB(
        id=new_id,
        query=query,
        date_display=date_str,
        results=final_results,
        raw_response=final_raw
    )
    db.add(db_item)
    db.commit()
    db.refresh(db_item)
    
    return {
        "id": db_item.id,
        "query": db_item.query,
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

app.mount("/", StaticFiles(directory="client", html=True), name="static")

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
