FROM node:22-alpine AS student
WORKDIR /src
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build
FROM python:3.13-slim
WORKDIR /app
RUN pip install --no-cache-dir fastapi uvicorn "psycopg[binary,pool]>=3.2,<4" "pwdlib[argon2]" "PyJWT>=2.10,<3" email-validator httpx "pymongo>=4.10,<5" "redis>=5,<7" itsdangerous
COPY *.py ./
COPY --from=student /src/dist /app/student
USER 10001:10001
CMD ["sh","-c","exec uvicorn cloud:app --host 0.0.0.0 --port \"$PORT\" --no-access-log"]
