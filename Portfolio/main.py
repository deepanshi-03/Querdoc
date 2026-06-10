import os
from typing import List, Dict, Optional
from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from dotenv import load_dotenv
import uvicorn

load_dotenv()

import rag_service


app = FastAPI(title="Agentic Document Q&A Server")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Pydantic models for request/response bodies
class QueryRequest(BaseModel):
    message: str
    history: Optional[List[Dict[str, str]]] = []

class QueryResponse(BaseModel):
    answer: str
    tool_called: bool

@app.post("/api/upload")
async def upload_document(file: UploadFile = File(...)):
    """Uploads and indexes a document."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Filename cannot be empty.")

    ext = os.path.splitext(file.filename)[1].lower()
    if ext not in ['.pdf', '.txt', '.md']:
        raise HTTPException(status_code=400, detail="Unsupported file format. Please upload PDF, TXT, or MD.")

    try:
        data = await file.read()
        result = rag_service.index_document(file.filename, data)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to process document: {str(e)}")

@app.post("/api/query", response_model=QueryResponse)
async def query_agent(payload: QueryRequest):
    """Processes user query using the Gemini Agent and local ChromaDB search."""
    if not payload.message.strip():
        raise HTTPException(status_code=400, detail="Query message cannot be empty.")

    try:
        result = rag_service.run_agent_query(payload.message, payload.history)
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Agent failed to reply: {str(e)}")

@app.get("/api/documents")
async def list_documents():
    """Lists all successfully indexed documents."""
    try:
        docs = rag_service.get_indexed_documents()
        return {"documents": docs}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.delete("/api/documents")
async def remove_all_documents():
    """Deletes all indexed documents."""
    try:
        rag_service.delete_all_documents()
        return {"status": "success", "message": "All documents successfully removed."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.delete("/api/documents/{doc_name}")
async def remove_document(doc_name: str):
    """Deletes vector embeddings for a given document."""
    try:
        rag_service.delete_document(doc_name)
        return {"status": "success", "message": f"Document '{doc_name}' successfully removed."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
os.makedirs(STATIC_DIR, exist_ok=True)

app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")

if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
