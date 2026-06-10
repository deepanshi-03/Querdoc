import io
import os
import re
import json
from typing import List, Dict, Any
from openai import OpenAI
import chromadb
from pypdf import PdfReader
from dotenv import load_dotenv

load_dotenv()

# Initialize OpenAI-compatible client pointing at the LiteLLM proxy
client = OpenAI(
    base_url=os.environ["LITELLM_PROXY_API_BASE"],
    api_key=os.environ["LITELLM_PROXY_GEMINI_API_KEY"],
)

CHAT_MODEL = os.getenv("MODEL", "gemini/gemini-2.5-flash")
EMBED_MODEL = os.getenv("EMBED_MODEL", "gemini/gemini-embedding-001")

# Initialize ChromaDB persistent client
DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".chromadb")
chroma_client = chromadb.PersistentClient(path=DB_PATH)
collection = chroma_client.get_or_create_collection(name="document_chunks")


def parse_pdf(data: bytes) -> str:
    reader = PdfReader(io.BytesIO(data))
    text = ""
    for page in reader.pages:
        page_text = page.extract_text()
        if page_text:
            text += page_text + "\n"
    return text


def split_text(text: str, chunk_size: int = 800, overlap: int = 150) -> List[str]:
    text = re.sub(r'\s+', ' ', text).strip()
    chunks = []
    start = 0
    while start < len(text):
        end = start + chunk_size
        chunks.append(text[start:end])
        start += chunk_size - overlap
    return chunks


def generate_embedding(text: str) -> List[float]:
    try:
        response = client.embeddings.create(model=EMBED_MODEL, input=text)
        return response.data[0].embedding
    except Exception as e:
        print(f"Error generating embedding: {e}")
        raise


def index_document(doc_name: str, data: bytes) -> Dict[str, Any]:
    if doc_name.lower().endswith('.pdf'):
        text = parse_pdf(data)
    else:
        text = data.decode('utf-8', errors='ignore')

    if not text.strip():
        raise ValueError("Document has no readable text content.")

    chunks = split_text(text)
    ids, embeddings, metadatas, documents = [], [], [], []

    for i, chunk in enumerate(chunks):
        embedding = generate_embedding(chunk)
        ids.append(f"{doc_name}_chunk_{i}")
        embeddings.append(embedding)
        metadatas.append({"doc_name": doc_name, "chunk_index": i})
        documents.append(chunk)

    collection.add(ids=ids, embeddings=embeddings, metadatas=metadatas, documents=documents)
    return {"status": "success", "document_name": doc_name, "chunks_count": len(chunks)}


def get_indexed_documents() -> List[str]:
    try:
        results = collection.get()
        if not results or not results['metadatas']:
            return []
        return list(set(meta['doc_name'] for meta in results['metadatas'] if meta))
    except Exception:
        return []


def delete_document(doc_name: str):
    collection.delete(where={"doc_name": doc_name})


def delete_all_documents():
    results = collection.get(include=[])
    if results and results['ids']:
        collection.delete(ids=results['ids'])


def search_document_chunks(query: str) -> str:
    """Search uploaded documents for sections semantically similar to the query."""
    try:
        query_embedding = generate_embedding(query)
        results = collection.query(query_embeddings=[query_embedding], n_results=4)
        if not results or not results['documents'] or not results['documents'][0]:
            return "No matching document context found."
        context_parts = []
        for doc, meta in zip(results['documents'][0], results['metadatas'][0]):
            doc_name = meta.get('doc_name', 'Unknown')
            context_parts.append(f"--- Context from [{doc_name}] ---\n{doc}")
        return "\n\n".join(context_parts)
    except Exception as e:
        return f"Error searching vector database: {str(e)}"


_SEARCH_TOOL = {
    "type": "function",
    "function": {
        "name": "search_document_chunks",
        "description": "Search uploaded documents for sections semantically similar to the query.",
        "parameters": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "The search query."}
            },
            "required": ["query"],
        },
    },
}

_SYSTEM_INSTRUCTION = (
    "You are a helpful, intelligent Agentic Document Q&A assistant. "
    "You have access to a semantic search tool `search_document_chunks` to search "
    "through documents uploaded by the user.\n\n"
    "CRITICAL INSTRUCTIONS:\n"
    "1. ONLY answer questions using the facts retrieved from the `search_document_chunks` tool. "
    "Never assume or extrapolate facts not present in the retrieved chunks.\n"
    "2. If the user's question asks about something not covered in the uploaded documents, "
    "state clearly that the documents do not contain that information.\n"
    "3. If a question is a simple greeting or doesn't relate to document content, "
    "answer politely without calling the search tool.\n"
    "4. Cite the document name using (Source: file_name.pdf) format."
)


def run_agent_query(user_message: str, history: List[Dict[str, str]] = None) -> Dict[str, Any]:
    if history is None:
        history = []

    messages = [{"role": "system", "content": _SYSTEM_INSTRUCTION}]
    for msg in history:
        role = "assistant" if msg.get("role") == "model" else msg.get("role", "user")
        messages.append({"role": role, "content": msg.get("content", "")})
    messages.append({"role": "user", "content": user_message})

    tool_called = False

    try:
        while True:
            response = client.chat.completions.create(
                model=CHAT_MODEL,
                messages=messages,
                tools=[_SEARCH_TOOL],
                tool_choice="auto",
            )

            choice = response.choices[0]

            if choice.message.tool_calls:
                tool_called = True
                # Serialize to dict so the message list stays JSON-safe
                messages.append(choice.message.model_dump(exclude_unset=True))
                for tool_call in choice.message.tool_calls:
                    args = json.loads(tool_call.function.arguments)
                    result = search_document_chunks(args["query"])
                    messages.append({
                        "role": "tool",
                        "tool_call_id": tool_call.id,
                        "content": result,
                    })
            else:
                answer = choice.message.content
                # Gemini sometimes returns None content after a tool call round-trip
                if not answer and tool_called:
                    answer = "I found relevant information in your documents but was unable to compose a response. Please try rephrasing your question."
                elif not answer:
                    answer = ""
                return {"answer": answer, "tool_called": tool_called}

    except Exception as e:
        print(f"Error in agent execution: {e}")
        return {
            "answer": f"An error occurred while processing your request: {str(e)}",
            "tool_called": False,
        }
