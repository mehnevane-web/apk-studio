# صورة جاهزة: Node + Java 17 + Android SDK + Cordova (لبناء APK حقيقي)
FROM node:20-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends openjdk-17-jdk-headless gradle unzip curl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV ANDROID_HOME=/opt/android ANDROID_SDK_ROOT=/opt/android
ENV PATH=$PATH:/opt/android/cmdline-tools/latest/bin:/opt/android/platform-tools
RUN mkdir -p /opt/android/cmdline-tools && cd /opt/android/cmdline-tools \
 && curl -fsSL -o t.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip \
 && unzip -q t.zip && mv cmdline-tools latest && rm t.zip \
 && yes | sdkmanager --licenses >/dev/null \
 && sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0"
RUN npm i -g cordova@12
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY . .
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
VOLUME /app/data
CMD ["node","server.js"]
