`default_nettype none

// Manda "1.530" a un display serie (registro de desplazamiento + latch): 32 bits, cada byte
// a..g,dp (a primero), el primer byte es el dígito izquierdo. data cambia en el flanco descendente
// de clk_ser; data_en vale 1 durante los 32 bits y el latch es su flanco descendente.
module top_serial (
    output wire data,
    output wire clk_ser,
    output wire data_en
);
    wire clk;
    SB_HFOSC #(.CLKHF_DIV("0b00")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(clk));

    localparam [31:0] F = {8'h3f, 8'h4f, 8'h6d, 8'h86};   // F[0] sale primero: "1." 5 3 0

    reg [3:0] div = 4'd0;
    reg [5:0] i = 6'd0;                                    // 0..31 bits, 32..39 pausa
    always @(posedge clk) begin
        div <= div + 4'd1;
        if (div == 4'd15) i <= (i == 6'd39) ? 6'd0 : i + 6'd1;
    end
    assign clk_ser = div[3];
    assign data_en = i < 6'd32;
    assign data    = data_en & F[i[4:0]];
endmodule
