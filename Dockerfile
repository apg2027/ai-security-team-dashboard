ARG HERMES_BASE_IMAGE
FROM ${HERMES_BASE_IMAGE}
ARG JARVIS_BUILD_SHA=unknown
WORKDIR /opt/jarvis/app

RUN apt-get -o Acquire::Retries=3 update && \
    apt-get -o Acquire::Retries=3 install -y --no-install-recommends unzip curl && \
    rm -rf /var/lib/apt/lists/* && \
    curl -sSL https://composio.dev/install | bash && \
    cp /root/.composio/composio /usr/local/bin/composio && \
    chmod 755 /usr/local/bin/composio && \
    mkdir -p /root/.local/bin && ln -sf /usr/local/bin/composio /root/.local/bin/composio

RUN /opt/hermes/tools/python-3.14.9+20261021-linux-x64/bin/pip --python /opt/hermes/.venv/bin/python install --no-cache-dir PyYAML microsoft-teams-apps==2.1.1 msal==1.39.0
COPY app /opt/jarvis/app
COPY plugins /opt/jarvis/plugins
COPY personal /opt/jarvis/personal
COPY entrypoint.sh /opt/jarvis/entrypoint.sh
RUN chmod +x /opt/jarvis/entrypoint.sh
ENV JMC_BIND=0.0.0.0 JMC_PORT=8900 JMC_PERSIST_CONNECTIONS=1
ENV JARVIS_BUILD_SHA=${JARVIS_BUILD_SHA}
EXPOSE 8900
ENTRYPOINT ["/opt/jarvis/entrypoint.sh"]
