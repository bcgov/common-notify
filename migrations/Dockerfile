FROM flyway/flyway:12-alpine

# Copy migrations
COPY ./sql /flyway/sql
COPY ./assets /flyway/assets

# Non-root user
RUN adduser -D app
USER app

# No HEALTHCHECK: this runs once and exits, so it has no steady state to report. The old
# `CMD info` was shell form, and busybox has no `info`.
CMD ["info", "migrate"] 
