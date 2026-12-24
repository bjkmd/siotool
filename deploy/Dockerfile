# The official sitespeed.io image (Chrome, Firefox, ffmpeg, visual metrics)
# with the journeys, budgets and the budget plugin baked in, so a scheduler
# can run it without mounting anything:
#
#   docker build -f deploy/Dockerfile -t siotool .
#   docker run --rm --shm-size 2g siotool journeys/demoblaze.mjs --config config/native.json
ARG SITESPEED_VERSION=44.7.0
FROM sitespeedio/sitespeed.io:${SITESPEED_VERSION}

WORKDIR /sitespeed.io
COPY config/ config/
COPY budgets/ budgets/
COPY lib/ lib/
COPY plugins/ plugins/
COPY journeys/ journeys/
