package dev.litreview.service;

import org.springframework.web.client.RestClient;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import java.net.http.HttpClient;
import java.time.Duration;

final class HttpClients {
    static RestClient bounded(){
        // HTTP/1.1: Europe PMC cuts off HTTP/2 responses to the JDK client ("EOF reached while reading").
        var http=HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(7)).followRedirects(HttpClient.Redirect.NORMAL).build();
        var factory=new JdkClientHttpRequestFactory(http);factory.setReadTimeout(Duration.ofSeconds(18));
        return RestClient.builder().requestFactory(factory).defaultHeader("User-Agent","EvidenceLab/0.1 scholarly-research").build();
    }
}
