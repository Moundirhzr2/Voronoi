# Terroir : l'API sert aussi l'interface web ; une seule image, un seul processus.
FROM python:3.14-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MPLCONFIGDIR=/tmp/matplotlib

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Seuls les modules du serveur : la ligne de commande, la validation et les tests restent dans le dépôt.
COPY api.py donnees.py geometrie.py projets.py score.py ./
COPY web ./web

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
