# Terroir : l'API sert aussi l'interface web ; une seule image, un seul processus.

# 1. L'interface React, compilée par Vite. Node ne sert qu'à cette étape : il ne reste pas dans l'image finale.
FROM node:24-slim AS interface
WORKDIR /front
COPY front/package.json front/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY front/ ./
RUN npm run build

# 2. Le serveur Python, qui sert l'API et le dossier dist/ de l'étape 1.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MPLCONFIGDIR=/tmp/matplotlib

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Seuls les modules du serveur : la ligne de commande, la validation et les tests restent dans le dépôt.
COPY api.py activites.py donnees.py geometrie.py opportunite.py projets.py score.py ./
COPY --from=interface /front/dist ./front/dist

# Données téléchargées (une fois par ville) et recherches enregistrées : dans un volume,
# pour survivre aux mises à jour de l'image. Le serveur ne tourne pas en root.
RUN useradd --create-home --uid 10001 terroir && mkdir -p /app/data && chown terroir /app/data
USER terroir
VOLUME ["/app/data"]

EXPOSE 8010
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/api/sante', timeout=4)"
# Derrière un proxy (Render, Fly, Nginx…), les en-têtes X-Forwarded-* donnent la vraie origine des liens de partage.
CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8010", "--proxy-headers", "--forwarded-allow-ips", "*"]
