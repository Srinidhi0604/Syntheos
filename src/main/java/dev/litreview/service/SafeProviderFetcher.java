package dev.litreview.service;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Set;

/**
 * The only HTTP client used for AlphaFold DB assets. It contacts an allowlisted host over HTTPS,
 * follows redirects by hand while validating every hop, enforces read timeouts and a byte ceiling,
 * and never sends credentials.
 */
final class SafeProviderFetcher implements AlphaFoldService.Fetcher {
    static final Set<String> ALPHAFOLD_HOSTS=Set.of("alphafold.ebi.ac.uk");
    static final int MAX_REDIRECTS=5,CONNECT_TIMEOUT_MS=5_000,READ_TIMEOUT_MS=15_000;
    private static final String USER_AGENT="EvidenceLab/0.1 scholarly-research";

    @Override
    public AlphaFoldService.Reply fetch(String url,long maxBytes,String accept) throws IOException {
        URL current=validate(url,ALPHAFOLD_HOSTS);
        for(int hop=0;;hop++){
            HttpURLConnection c=(HttpURLConnection)current.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(CONNECT_TIMEOUT_MS);
            c.setReadTimeout(READ_TIMEOUT_MS);
            c.setRequestMethod("GET");
            c.setRequestProperty("User-Agent",USER_AGENT);
            if(accept!=null&&!accept.isBlank())c.setRequestProperty("Accept",accept);
            int status;
            try{status=c.getResponseCode();}
            catch(IOException e){c.disconnect();throw new AlphaFoldService.FetchFailure(true,"network",e.getMessage());}
            if(status>=300&&status<400&&status!=304){
                String location=c.getHeaderField("Location");
                c.disconnect();
                if(location==null||hop>=MAX_REDIRECTS)throw new AlphaFoldService.FetchFailure(false,"redirect","too many redirects or missing Location");
                URI next;
                try{next=current.toURI().resolve(location);}catch(Exception e){throw new AlphaFoldService.FetchFailure(false,"redirect","invalid redirect location");}
                try{current=validate(next.toString(),ALPHAFOLD_HOSTS);}
                catch(IllegalArgumentException e){throw new AlphaFoldService.FetchFailure(false,"redirect","redirect refused: "+e.getMessage());}
                continue;
            }
            String contentType=c.getContentType();
            String retryAfter=c.getHeaderField("Retry-After");
            long limit=status>=400?Math.min(maxBytes,131_072L):maxBytes;
            try(InputStream in=status>=400&&c.getErrorStream()!=null?c.getErrorStream():c.getInputStream()){
                if(in==null)return new AlphaFoldService.Reply(status,"",contentType,current.toString(),retryAfter);
                byte[] bytes=readLimited(in,limit);
                return new AlphaFoldService.Reply(status,new String(bytes,StandardCharsets.UTF_8),contentType,current.toString(),retryAfter);
            }catch(IOException e){
                if(e instanceof AlphaFoldService.FetchFailure)throw e;
                throw new AlphaFoldService.FetchFailure(true,"read",e.getMessage());
            }finally{c.disconnect();}
        }
    }

    private static byte[] readLimited(InputStream in,long limit) throws IOException {
        java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();
        byte[] buf=new byte[8192];
        long total=0;
        for(int n;(n=in.read(buf))>=0;){
            total+=n;
            if(total>limit)throw new AlphaFoldService.FetchFailure(false,"too-large","provider response exceeded "+limit+" bytes");
            out.write(buf,0,n);
        }
        return out.toByteArray();
    }

    /** HTTPS, allowlisted host, no user info, no non-default port, and an AlphaFold DB data path. */
    static URL validate(String raw,Set<String> allowedHosts){
        URI uri;
        try{uri=new URI(raw==null?"":raw.trim());}
        catch(Exception e){throw new IllegalArgumentException("not a valid URL");}
        if(!"https".equalsIgnoreCase(uri.getScheme()))throw new IllegalArgumentException("only https is allowed");
        if(uri.getRawUserInfo()!=null)throw new IllegalArgumentException("user info is not allowed");
        String host=uri.getHost();
        if(host==null||!allowedHosts.contains(host.toLowerCase(java.util.Locale.ROOT)))throw new IllegalArgumentException("host is not allowlisted");
        if(uri.getPort()!=-1&&uri.getPort()!=443)throw new IllegalArgumentException("non-default port is not allowed");
        String path=uri.getPath()==null?"":uri.getPath();
        boolean alphaFoldPath=path.matches("^/api/prediction/[A-Za-z0-9._-]+$")||path.matches("^/files/[A-Za-z0-9._-]+$");
        if(allowedHosts.equals(ALPHAFOLD_HOSTS)&&!alphaFoldPath)throw new IllegalArgumentException("path is not an AlphaFold DB data path");
        if(uri.getRawQuery()!=null||uri.getRawFragment()!=null)throw new IllegalArgumentException("query or fragment is not allowed");
        try{return uri.toURL();}
        catch(Exception e){throw new IllegalArgumentException("not a valid URL");}
    }
}
