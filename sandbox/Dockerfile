FROM mcr.microsoft.com/playwright@sha256:7852dc5a7d72f5fe458a597d690f6c42fbc8e9e26ddfa95f8e6ef552558d9bbf
LABEL cn.ideareel.runtime="phase3" org.opencontainers.image.description="IdeaReel isolated scene renderer"
WORKDIR /opt/ideareel
COPY playwright-core/ ./node_modules/playwright-core/
COPY runtime/ ./runtime/
ENV HOME=/tmp/home XDG_CACHE_HOME=/tmp/cache NODE_ENV=production
USER pwuser
ENTRYPOINT ["node", "/opt/ideareel/runtime/worker.mjs"]
