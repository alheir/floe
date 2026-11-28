`default_nettype none

// Eco UART 8N1 a 115200 (48 MHz): cada byte que llega por rx sale por tx. El transmisor usa 416
// ciclos por bit y el receptor 417, para que la trama de salida sea más corta que la de entrada
// y no se pierdan bytes que llegan seguidos.
module top_echo (
    input  wire rx,
    output wire tx
);
    wire clk;
    SB_HFOSC #(.CLKHF_DIV("0b00")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(clk));
    localparam DIVR = 417, DIVT = 416;

    // Receptor: flanco de bajada, mitad del start, 8 datos y el stop.
    reg [1:0] s = 2'b11;
    reg [8:0] rc = 9'd0;
    reg [3:0] rb = 4'd0;
    reg [7:0] rd = 8'd0;
    reg       rbusy = 1'b0, valid = 1'b0;
    wire r = s[1];
    always @(posedge clk) begin
        s <= {s[0], rx};
        valid <= 1'b0;
        if (!rbusy) begin
            if (!r) begin rbusy <= 1'b1; rc <= DIVR / 2; rb <= 4'd0; end
        end else if (rc == 9'd0) begin
            rc <= DIVR - 1;
            if (rb == 4'd0) begin if (r) rbusy <= 1'b0; else rb <= 4'd1; end
            else if (rb <= 4'd8) begin rd <= {r, rd[7:1]}; rb <= rb + 4'd1; end
            else begin rbusy <= 1'b0; valid <= r; end
        end else rc <= rc - 9'd1;
    end

    // Transmisor: {stop, dato, start} por un registro de desplazamiento.
    reg [9:0] sh = 10'h3ff;
    reg [3:0] tb = 4'd0;
    reg [8:0] tc = 9'd0;
    always @(posedge clk)
        if (tb == 4'd0) begin
            if (valid) begin sh <= {1'b1, rd, 1'b0}; tb <= 4'd10; tc <= DIVT - 1; end
        end else if (tc == 9'd0) begin
            sh <= {1'b1, sh[9:1]}; tb <= tb - 4'd1; tc <= DIVT - 1;
        end else tc <= tc - 9'd1;
    assign tx = sh[0];
endmodule
