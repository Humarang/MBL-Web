FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir gunicorn==23.0.0 && useradd --create-home --uid 10001 mbl && mkdir -p /data && chown mbl:mbl /data
COPY --chown=mbl:mbl server.py /app/server.py
COPY --chown=mbl:mbl public /app/public
USER mbl
ENV MBL_ONLINE=1 MBL_DATA_DIR=/data PORT=8000 PYTHONUNBUFFERED=1
EXPOSE 8000
VOLUME ["/data"]
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:${PORT} --workers 2 --threads 4 --timeout 120 server:application"]
