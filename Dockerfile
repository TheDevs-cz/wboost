FROM ghcr.io/thedevs-cz/php:8.5-wboost

ENV APP_ENV="prod" \
    APP_DEBUG=0 \
    PHP_OPCACHE_VALIDATE_TIMESTAMPS=0

# No xdebug in production. The base image has renamed this ini before, so match any
# prefix and fail the build if the extension is still loaded.
RUN rm $PHP_INI_DIR/conf.d/*php-ext-xdebug.ini \
    && ! php -m | grep -qi xdebug

COPY --link --chmod=755 .docker/on-startup.sh /docker-entrypoint.d/
COPY --link .docker/php/wboost.ini $PHP_INI_DIR/conf.d/zz-wboost.ini

COPY composer.json composer.lock symfony.lock ./
RUN composer install --no-dev --no-interaction --no-scripts

COPY . .

RUN bin/console importmap:install
RUN bin/console asset-map:compile

# Need to run again to trigger scripts with application code present
RUN composer install --no-dev --no-interaction --classmap-authoritative

ARG APP_VERSION
ENV SENTRY_RELEASE="${APP_VERSION}"
