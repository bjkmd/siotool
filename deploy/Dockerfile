# The official sitespeed.io image (Chrome, Firefox, ffmpeg, visual metrics)
# with the journeys, budgets and the budget plugin baked in, so a scheduler
# can run it without mounting anything:
#
#   docker build -f deploy/Dockerfile -t siotool .
#   docker run --rm --shm-size 2g siotool journeys/demoblaze.mjs --config config/native.json
#
# The result is written to /siotool/sitespeed-result: mount a folder there or
# let sitespeed.io upload it (--s3.bucketname).
ARG SITESPEED_VERSION=44.7.0
FROM sitespeedio/sitespeed.io:${SITESPEED_VERSION}

# Not /sitespeed.io: the base image declares that path a volume, and what a
# build puts into a volume is not reliably part of the image.
WORKDIR /siotool
COPY config/ config/
COPY budgets/ budgets/
COPY lib/ lib/
COPY plugins/ plugins/
COPY journeys/ journeys/
