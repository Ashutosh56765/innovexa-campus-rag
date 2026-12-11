# INNOVEXA – AI Campus Helpdesk & Document Q&A (RAG)

## Project Overview
INNOVEXA is a collaborative five-member Retrieval-Augmented Generation (RAG) web application designed as an AI-powered campus helpdesk. Students and academic staff can upload official campus documents—such as college handbooks, examination schedules, course syllabi, and administrative circulars—and ask natural-language questions through an AI chatbot that returns grounded answers with exact document names and page or section citations.

## Problem Statement
Campus information is frequently scattered across lengthy PDFs, static circulars, and separate handbooks, making it slow and error-prone for students to locate accurate rules, exam timetables, or syllabus requirements. General-purpose chatbots cannot reliably answer institution-specific questions without hallucinating or lacking verifiable references. INNOVEXA solves this by indexing uploaded institutional documents into vector embeddings and grounding every response strictly in retrieved source passages with explicit document, page, and section citations.

## Features (Planned)
- **Campus Document Upload & Indexing:** Upload handbooks, exam schedules, syllabi, and circulars with MIME/size validation, page-aware text extraction, and metadata tagging.
- **Semantic Vector Retrieval:** Generate embeddings via the Google Gemini API and index document chunks in MongoDB Atlas Vector Search.
- **Grounded AI Helpdesk Chat:** Ask natural-language questions and receive answers strictly grounded in retrieved institutional passages, with an explicit fallback when source documents lack the answer.
- **Exact Source Citations:** Display verified `documentName`, `pageNumber`, and `sectionTitle` citations alongside chatbot responses.
- **Document Management:** View indexed campus documents and remove outdated circulars or schedules along with their vector chunks.

## Technology Stack
- **Frontend:** React.js with Vite (`client/`)
- **Backend:** Node.js with Express.js (`server/`)
- **Database & Vector Search:** MongoDB Atlas with Atlas Vector Search
- **AI / Embeddings & Generation:** Google Gemini API
- **Testing:** Frontend and backend test suites (`tests/frontend/`, `tests/backend/`)

## Architecture
INNOVEXA uses a decoupled MERN + RAG architecture:

```text
[React + Vite Client] ---> [Express.js REST API] ---> [MongoDB Atlas + Vector Search]
                                   |
                                   +---> [Google Gemini API (Embeddings & Generation)]
```

- **Client (`client/src/`):** Handles document upload UI, chat interface, citation rendering, and REST API integration without holding any backend secrets.
- **Server (`server/`):** Validates inputs and uploaded files, parses documents into page/section chunks, generates embeddings and RAG completions via Google Gemini (backend-only), and queries MongoDB Atlas Vector Search.
- Detailed specifications are maintained in [docs/architecture.md](docs/architecture.md), [docs/data-flow.md](docs/data-flow.md), [docs/api-documentation.md](docs/api-documentation.md), and [docs/database-schema.md](docs/database-schema.md).

## Folder Structure
```text
innovexa-ai-campus-helpdesk/
├── client/                  # React.js + Vite frontend application
│   └── src/
│       ├── assets/          # Static assets (images, icons, styles)
│       ├── components/      # Reusable UI components
│       ├── context/         # React Context providers
│       ├── hooks/           # Custom React hooks
│       ├── pages/           # Route-level page views
│       ├── services/        # API client modules
│       └── utils/           # Frontend helper utilities
├── server/                  # Node.js + Express.js backend application
│   ├── config/          # Environment, database, and AI client setup
│   ├── controllers/     # Request/response route handlers
│   ├── middleware/      # Validation, upload, error, and security middleware
│   ├── models/          # Mongoose/MongoDB schemas
│   ├── routes/          # Express route definitions
│   ├── services/        # RAG, parsing, embedding, and Gemini services
│   ├── uploads/         # Temporary/local document upload staging (gitignored)
│   └── utils/           # Backend helper utilities
├── docs/                    # Architecture, data flow, API, and schema docs
│   ├── architecture.md
│   ├── data-flow.md
│   ├── api-documentation.md
│   └── database-schema.md
├── skills/                  # AI agent instructions and security review rules
│   ├── SKILL.md
│   └── security-review.md
├── tests/                   # Automated verification suites
│   ├── frontend/
│   └── backend/
├── .env.example             # Environment variable template (no real secrets)
├── .gitignore               # Excluded files, secrets, uploads, logs, and builds
├── package.json             # Root project metadata and placeholder scripts
├── README.md                # Project overview and setup documentation
└── Skill.md                 # Root AI agent & engineering standards guide
```

## AI Skill Files & Engineering Standards
This repository includes dedicated skill and security specifications to keep human contributors and AI coding agents aligned:
- [Skill.md](Skill.md): Root guide defining the project role, confirmed MERN + RAG stack, modular architecture boundaries, **RCTCO** (Role, Context, Task, Constraints, Output) prompt engineering rules, AI agent execution rules, and feature completion gates.
- [skills/SKILL.md](skills/SKILL.md): Practical development standards covering client/server layering, coding conventions, branch safety across five contributors, documentation synchronization, and backend-only secret isolation.
- [skills/security-review.md](skills/security-review.md): Mandatory pre-merge security checklist covering secret hygiene, file upload validation, input/output sanitization, XSS/injection/broken access control/CSRF/CORS protections, prompt-injection defense, rate limits, AI API failure handling, and dependency auditing.

## Team Contribution Placeholders
Designed for five team members collaborating via separate Git branches and individual commits in a shared public GitHub repository:
- **Member 1:** `[Name Placeholder]` — `[GitHub Handle Placeholder]` — `[Assigned Module / Branch Placeholder]`
- **Member 2:** `[Name Placeholder]` — `[GitHub Handle Placeholder]` — `[Assigned Module / Branch Placeholder]`
- **Member 3:** `[Name Placeholder]` — `[GitHub Handle Placeholder]` — `[Assigned Module / Branch Placeholder]`
- **Member 4:** `[Name Placeholder]` — `[GitHub Handle Placeholder]` — `[Assigned Module / Branch Placeholder]`
- **Member 5:** `[Name Placeholder]` — `[GitHub Handle Placeholder]` — `[Assigned Module / Branch Placeholder]`

## Environment Configuration
- Copy `.env.example` to `.env` for local development. **Never commit `.env` or real credentials.**
- **Backend-only variables:** `PORT`, `NODE_ENV`, `CLIENT_ORIGIN`, `MONGODB_URI`, `MONGODB_DB_NAME`, `MONGODB_VECTOR_INDEX_NAME`, `GEMINI_API_KEY`, `GEMINI_EMBEDDING_MODEL`, `GEMINI_GENERATION_MODEL`, `UPLOAD_DIR`, `MAX_UPLOAD_SIZE_MB`.
- **Frontend public variable (Vite):** `VITE_API_BASE_URL` (never expose MongoDB or Gemini secrets with a `VITE_` prefix).

## Setup Instructions (Placeholder)
> **Status:** Foundation structure only. Application modules and package dependencies will be initialized after foundation review.

1. **Clone the repository** and create a feature branch (`git checkout -b feature/<module-name>`).
2. **Create your local environment file** by copying `.env.example` to `.env` and populating your own local MongoDB Atlas and Google Gemini credentials.
3. **Install frontend and backend dependencies** (commands to be added once `client/package.json` and `server/package.json` are initialized).
4. **Configure MongoDB Atlas Vector Search** using the index layout in `docs/database-schema.md`.
5. **Run development servers and tests** once implementation modules are added.

## Screenshots (Placeholder)
- `[Screenshot Placeholder: Document Upload & Indexing View]`
- `[Screenshot Placeholder: AI Helpdesk Chat with Document & Page/Section Citations]`

## Live Deployment URL (Placeholder)
- **Frontend / Full-Stack URL:** `[Live Deployment URL Placeholder]`
- **API Base URL:** `[Deployed API URL Placeholder]`
